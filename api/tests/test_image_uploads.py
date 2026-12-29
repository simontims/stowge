"""Photo uploads through the real form parser and Pillow, from the request bytes to the stored files."""
import base64
from io import BytesIO

import pytest
from fastapi import UploadFile
from PIL import Image

from conftest import auth_cookies_isolated
from stowge.images import process_for_identify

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


def _sideways_photo() -> bytes:
    """What a phone held upright often saves: a wide photo with a tag that says to turn it clockwise.
    Seen the right way up it is tall, red at the top and blue at the bottom."""
    photo = Image.new("RGB", (640, 480), (220, 20, 20))
    photo.paste((20, 20, 220), (320, 0, 640, 480))
    exif = Image.Exif()
    exif[0x0112] = 6
    buffer = BytesIO()
    photo.save(buffer, "JPEG", exif=exif)
    return buffer.getvalue()


def _assert_upright(content: bytes):
    image = Image.open(BytesIO(content))
    assert image.height > image.width
    assert image.getexif().get(0x0112, 1) == 1, "a leftover tag would turn the photo a second time"
    pixels = image.convert("RGB")
    top = pixels.getpixel((image.width // 2, image.height // 5))
    bottom = pixels.getpixel((image.width // 2, image.height * 4 // 5))
    assert top[0] > 150 > top[2]
    assert bottom[2] > 150 > bottom[0]


def test_a_photo_tagged_as_sideways_is_stored_upright(isolated_client, cookies):
    files = {"images": ("phone.jpg", _sideways_photo(), "image/jpeg")}
    stored = isolated_client.post("/api/images/store", files=files, cookies=cookies)
    assert stored.status_code == 200, stored.text

    item = {"name": "Phone photo", "stored_images": stored.json()["stored_images"]}
    created = isolated_client.post("/api/items", json=item, cookies=cookies)
    assert created.status_code == 200, created.text

    image = isolated_client.get(f"/api/items/{created.json()['id']}", cookies=cookies).json()["images"][0]
    for url in (image["thumb_url"], image["display_url"]):
        response = isolated_client.get(url, cookies=cookies)
        assert response.status_code == 200
        _assert_upright(response.content)


def test_the_ai_gets_a_sideways_photo_upright():
    [encoded] = process_for_identify([UploadFile(BytesIO(_sideways_photo()), filename="phone.jpg")])
    _assert_upright(base64.b64decode(encoded))
