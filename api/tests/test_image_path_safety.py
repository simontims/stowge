"""Photo paths and ids sent by a browser must never reach files outside the photo folders."""
from io import BytesIO

import pytest
from conftest import auth_cookies_isolated, write_asset
from PIL import Image

from stowge.backup_restore import gather_referenced_assets
from stowge.images import asset_abs_path, b64_from_stored_paths, cleanup_asset_paths
from stowge.models import Location, Part, PartImage

pytestmark = pytest.mark.isolated


@pytest.fixture
def assets(tmp_path, monkeypatch):
    folder = tmp_path / "assets"
    folder.mkdir()
    monkeypatch.setenv("ASSETS_DIR", str(folder))
    return folder


@pytest.fixture
def cookies(isolated_db):
    return auth_cookies_isolated(isolated_db, "paths@example.com", role="user")


def _upload(client, cookies) -> dict:
    out = BytesIO()
    Image.new("RGB", (30, 20), (200, 0, 0)).save(out, format="JPEG")
    response = client.post(
        "/api/images/store", files={"images": ("a.jpg", out.getvalue(), "image/jpeg")}, cookies=cookies,
    )
    assert response.status_code == 200, response.text
    return response.json()["stored_images"][0]


BAD_PATHS = ["/etc/hostname", "../secret.txt", "a/../../secret.txt", "backups/stowge.tar.gz", "..", "photo/thumb.webp/..",
             "photo/thumb.webp\n", "./photo/thumb.webp", "a/b/thumb.webp"]


@pytest.mark.parametrize("path", BAD_PATHS)
def test_only_photo_files_resolve(assets, path):
    assert asset_abs_path(path) is None


def test_a_symlink_out_of_the_assets_folder_does_not_resolve(assets, tmp_path):
    outside = tmp_path / "outside"
    write_asset(outside, "thumb.webp")
    (assets / "link").symlink_to(outside)
    assert asset_abs_path("link/thumb.webp") is None


def test_cleanup_ignores_paths_that_are_not_photos(assets, tmp_path):
    secret = write_asset(tmp_path, "secret.txt")
    backup = write_asset(assets, "backups/stowge.tar.gz")
    assert cleanup_asset_paths([str(secret), "../secret.txt", "backups/stowge.tar.gz"]) == 0
    assert secret.exists() and backup.exists()


def test_new_item_ignores_paths_and_type_sent_by_the_browser(isolated_client, isolated_db, cookies, assets, tmp_path):
    secret = write_asset(tmp_path, "secret.txt", b"secret")
    stored = _upload(isolated_client, cookies)
    sent = {**stored, "path_thumb": str(secret), "path_display": "../secret.txt", "path_original": str(secret),
            "mime": "text/html"}
    response = isolated_client.post("/api/items", json={"name": "Item", "stored_images": [sent]}, cookies=cookies)
    assert response.status_code == 200, response.text
    db = isolated_db()
    try:
        image = db.query(PartImage).one()
        assert (image.path_thumb, image.path_display) == (stored["path_thumb"], stored["path_display"])
        assert image.path_original == stored["path_original"]
        assert image.mime == stored["mime"]
        assert (image.width, image.height) == (30, 20)
    finally:
        db.close()


@pytest.mark.parametrize("image_id", ["missing", "..", "/etc", "backups", "", None, 5, ["x"]])
def test_new_item_refuses_a_photo_that_was_not_uploaded(isolated_client, isolated_db, cookies, assets, image_id):
    write_asset(assets, "backups/stowge.tar.gz")
    body = {"name": "Item", "stored_images": [
        {"id": image_id, "path_thumb": "/etc/hostname", "path_display": "/etc/hostname"}]}
    response = isolated_client.post("/api/items", json=body, cookies=cookies)
    assert response.status_code == 400, response.text
    db = isolated_db()
    try:
        assert db.query(Part).count() == 0
    finally:
        db.close()


@pytest.mark.parametrize("stored_images", ["text", {"id": "x"}, ["x"]])
def test_new_item_refuses_a_malformed_photo_list(isolated_client, cookies, assets, stored_images):
    body = {"name": "Item", "stored_images": stored_images}
    assert isolated_client.post("/api/items", json=body, cookies=cookies).status_code == 400


def test_a_photo_cannot_be_attached_twice(isolated_client, cookies, assets):
    stored = _upload(isolated_client, cookies)
    twice = {"name": "Item", "stored_images": [stored, stored]}
    assert isolated_client.post("/api/items", json=twice, cookies=cookies).status_code == 400
    once = {"name": "Item", "stored_images": [stored]}
    assert isolated_client.post("/api/items", json=once, cookies=cookies).status_code == 200
    assert isolated_client.post("/api/items", json=once, cookies=cookies).status_code == 400


def test_discard_never_deletes_other_folders(isolated_client, cookies, assets, tmp_path):
    outside = write_asset(tmp_path, "victim/keep.txt")
    backup = write_asset(assets, "backups/stowge.tar.gz")
    stored = _upload(isolated_client, cookies)
    ids = ["..", ".", "backups", "/", str(outside.parent), "../victim", "a/../../victim"]
    response = isolated_client.post("/api/images/discard", json={"image_ids": ids}, cookies=cookies)
    assert response.status_code == 200, response.text
    assert response.json()["deleted"] == 0
    assert outside.exists() and backup.exists() and (assets / stored["path_thumb"]).exists()


@pytest.mark.parametrize("field", ["photo_path", "icon_path"])
def test_locations_accept_only_uploaded_unused_photos(isolated_client, isolated_db, cookies, assets, tmp_path, field):
    secret = write_asset(tmp_path, "secret.txt")
    write_asset(assets, "backups/stowge.tar.gz")
    on_item = _upload(isolated_client, cookies)
    item = {"name": "Item", "stored_images": [on_item]}
    assert isolated_client.post("/api/items", json=item, cookies=cookies).status_code == 200
    location = isolated_client.post("/api/locations", json={"name": "Shelf"}, cookies=cookies).json()["id"]

    for path in [str(secret), "../secret.txt", "backups/stowge.tar.gz", on_item["path_display"], on_item["path_thumb"]]:
        body = {field: path}
        assert isolated_client.post("/api/locations", json={"name": "Bad", **body}, cookies=cookies).status_code == 400
        assert isolated_client.patch(f"/api/locations/{location}", json=body, cookies=cookies).status_code == 400

    own = _upload(isolated_client, cookies)
    body = {field: own["path_display"]}
    assert isolated_client.patch(f"/api/locations/{location}", json=body, cookies=cookies).status_code == 200
    # Sending the current value again is what the edit form does.
    assert isolated_client.patch(f"/api/locations/{location}", json=body, cookies=cookies).status_code == 200
    # A photo that a location uses is not an orphan.
    discard = isolated_client.post("/api/images/discard", json={"image_ids": [own["id"]]}, cookies=cookies)
    assert discard.json()["skipped_linked"] == 1
    assert (assets / own["path_display"]).exists()


def test_bad_paths_already_in_the_database_are_not_served_or_deleted(
    isolated_client, isolated_db, cookies, assets, tmp_path
):
    secret = write_asset(tmp_path, "secret.txt", b"secret")
    db = isolated_db()
    try:
        part = Part(name="Old", is_deleted=0, status="draft", quantity=1)
        location = Location(name="Old place", photo_path=str(secret))
        db.add_all([part, location])
        db.flush()
        db.add(PartImage(id="bad", part_id=part.id, path_thumb=str(secret), path_display=str(secret),
                         mime="text/plain", is_primary=1))
        db.commit()
        location_id = location.id
    finally:
        db.close()

    signed = isolated_client.get("/api/images/bad/signed", cookies=cookies)
    assert signed.status_code == 200, signed.text
    url = next(value for value in signed.json().values() if isinstance(value, str) and value.startswith("/api/"))
    assert isolated_client.get(url, cookies=cookies).status_code == 404
    assert isolated_client.get(f"/api/locations/{location_id}/photo", cookies=cookies).status_code == 404
    assert isolated_client.delete("/api/images/bad", cookies=cookies).status_code == 200
    assert isolated_client.delete(f"/api/locations/{location_id}", cookies=cookies).status_code == 200
    assert secret.read_bytes() == b"secret"


def test_rotate_and_rescan_never_touch_a_file_outside_the_photo_folders(
    isolated_client, isolated_db, cookies, assets, tmp_path, monkeypatch
):
    outside = tmp_path / "private.webp"
    Image.new("RGB", (30, 20), (0, 0, 200)).save(outside)
    before = outside.read_bytes()
    db = isolated_db()
    try:
        part = Part(name="Old", is_deleted=0, status="draft", quantity=1)
        db.add(part)
        db.flush()
        db.add(PartImage(id="bad", part_id=part.id, path_thumb="../private.webp", path_display=str(outside),
                         mime="image/webp", is_primary=1))
        db.commit()
    finally:
        db.close()

    isolated_client.post("/api/images/bad/rotate", cookies=cookies)
    assert outside.read_bytes() == before
    assert b64_from_stored_paths([str(outside), "../private.webp"]) == []


def test_a_location_photo_must_be_the_display_file(isolated_client, cookies, assets):
    unused = _upload(isolated_client, cookies)
    body = {"name": "Shelf", "photo_path": unused["path_thumb"]}
    assert isolated_client.post("/api/locations", json=body, cookies=cookies).status_code == 400
    body["photo_path"] = unused["path_display"]
    both = {**body, "icon_path": unused["path_display"]}
    assert isolated_client.post("/api/locations", json=both, cookies=cookies).status_code == 400
    assert isolated_client.post("/api/locations", json=body, cookies=cookies).status_code == 200


@pytest.mark.parametrize("size", [10**30, -1, 0, True, "30", None])
def test_an_odd_photo_size_is_dropped(isolated_client, isolated_db, cookies, assets, size):
    stored = _upload(isolated_client, cookies)
    body = {"name": "Item", "stored_images": [{**stored, "width": size}]}
    assert isolated_client.post("/api/items", json=body, cookies=cookies).status_code == 200
    db = isolated_db()
    try:
        assert db.query(PartImage).one().width is None
    finally:
        db.close()


@pytest.mark.parametrize("image_ids", [5, "text", [5], [None], {"a": 1}])
def test_discard_refuses_malformed_ids(isolated_client, cookies, assets, image_ids):
    response = isolated_client.post("/api/images/discard", json={"image_ids": image_ids}, cookies=cookies)
    assert response.status_code == 400


def test_discard_does_not_match_a_used_photo_by_another_case(isolated_client, cookies, assets):
    stored = _upload(isolated_client, cookies)
    body = {"name": "Item", "stored_images": [stored]}
    assert isolated_client.post("/api/items", json=body, cookies=cookies).status_code == 200
    (assets / stored["id"].upper()).symlink_to(assets / stored["id"])  # like a case-insensitive disk
    isolated_client.post("/api/images/discard", json={"image_ids": [stored["id"].upper()]}, cookies=cookies)
    assert (assets / stored["path_thumb"]).exists()


def test_rows_written_on_windows_still_work(assets):
    file = write_asset(assets, "photo/thumb.webp")
    assert asset_abs_path("photo\\thumb.webp") == str(file)
    assert asset_abs_path("..\\secret.txt") is None
    assert cleanup_asset_paths(["photo\\thumb.webp"]) == 1
    assert not file.parent.exists()


def test_backups_leave_out_paths_that_are_not_photos(isolated_db, assets):
    db = isolated_db()
    try:
        part = Part(name="Old", is_deleted=0, status="draft", quantity=1)
        db.add(part)
        db.flush()
        db.add(PartImage(id="ok", part_id=part.id, path_thumb="ok/thumb.webp", path_display="ok/display.webp",
                         mime="image/webp", is_primary=1))
        db.add(PartImage(id="bad", part_id=part.id, path_thumb="../secret.txt", path_display="backups/a.tar.gz",
                         path_original="/etc/hostname", mime="image/webp", is_primary=0))
        db.commit()
        assert gather_referenced_assets(db) == {"ok/thumb.webp", "ok/display.webp"}
    finally:
        db.close()
