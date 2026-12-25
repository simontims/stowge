"""Photo uploads through the real form parser and Pillow, from the request bytes to the stored files."""
from io import BytesIO

import pytest
from PIL import Image

from conftest import auth_cookies_isolated

BOUNDARY = "stowge-boundary"


def _photo(fmt: str, colour=(200, 30, 30), size=(640, 480)) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", size, colour).save(buffer, fmt)
    return buffer.getvalue()


def _part(filename: str, content: bytes, content_type: str) -> bytes:
    head = f'Content-Disposition: form-data; name="images"; filename="{filename}"\r\nContent-Type: {content_type}\r\n\r\n'
    return f"--{BOUNDARY}\r\n".encode() + head.encode() + content + b"\r\n"


@pytest.fixture
def cookies(isolated_db, tmp_path, monkeypatch):
    monkeypatch.setenv("ASSETS_DIR", str(tmp_path))
    return auth_cookies_isolated(isolated_db, "uploads@example.com", role="admin")


def _post_raw(client, cookies, body: bytes):
    return client.post(
        "/api/images/store", content=body, cookies=cookies,
        headers={"Content-Type": f"multipart/form-data; boundary={BOUNDARY}"},
    )


def test_several_photos_are_stored_in_order_and_can_be_viewed(isolated_client, cookies):
    files = [
        ("images", ("red.jpg", _photo("JPEG", (200, 0, 0)), "image/jpeg")),
        ("images", ("Büro \"1\".png", _photo("PNG", (0, 200, 0)), "image/png")),
        ("images", ("blue.webp", _photo("WEBP", (0, 0, 200)), "image/webp")),
    ]
    response = isolated_client.post("/api/images/store", files=files, cookies=cookies)
    assert response.status_code == 200, response.text

    item = {"name": "Three photos", "stored_images": response.json()["stored_images"]}
    assert isolated_client.post("/api/items", json=item, cookies=cookies).status_code == 200

    strongest = []
    for uploaded in response.json()["uploaded_images"]:
        thumb = isolated_client.get(uploaded["thumb_url"], cookies=cookies)
        assert thumb.status_code == 200
        pixel = Image.open(BytesIO(thumb.content)).convert("RGB").getpixel((5, 5))
        strongest.append(pixel.index(max(pixel)))
    assert strongest == [0, 1, 2]


def test_photo_bytes_that_look_like_a_boundary_survive(isolated_client, cookies):
    # A JPEG may carry anything after its end marker, including text close to the form boundary.
    photo = _photo("JPEG") + f"\r\n--{BOUNDARY[:-1]}\r\n\r\n--".encode() * 50
    body = _part("tricky.jpg", photo, "image/jpeg") + _part("next.png", _photo("PNG"), "image/png")
    response = _post_raw(isolated_client, cookies, body + f"--{BOUNDARY}--\r\n".encode())
    assert response.status_code == 200, response.text
    assert len(response.json()["stored_images"]) == 2


def test_a_file_that_is_not_an_image_is_refused(isolated_client, cookies):
    response = isolated_client.post(
        "/api/images/store", files={"images": ("notes.jpg", b"not an image", "image/jpeg")}, cookies=cookies,
    )
    assert 400 <= response.status_code < 500, response.text


def test_a_malformed_form_is_a_client_error(isolated_client, cookies):
    response = _post_raw(isolated_client, cookies, b"no boundary in this body at all")
    assert 400 <= response.status_code < 500, response.text
