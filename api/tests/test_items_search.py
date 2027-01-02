from conftest import auth_cookies_isolated

from stowge.models import Tag


def _create_item(client, cookies: dict, **payload) -> str:
    response = client.post("/api/items", json={"name": "Searchable Item", **payload}, cookies=cookies)
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _create_tag(isolated_db, name: str) -> str:
    db = isolated_db()
    try:
        tag = Tag(name=name)
        db.add(tag)
        db.commit()
        return tag.id
    finally:
        db.close()


def test_items_search_matches_description_and_returns_description(isolated_client, isolated_db):
    cookies = auth_cookies_isolated(isolated_db, "items_search@example.com", role="admin")
    tools = _create_tag(isolated_db, "Tools")
    outdoors = _create_tag(isolated_db, "Outdoors")

    _create_item(
        isolated_client,
        cookies,
        name="Socket wrench",
        description="Metric deep socket set for engine work",
        tag_ids=[tools],
    )
    _create_item(
        isolated_client,
        cookies,
        name="Camping mug",
        description="Enamel cup for the van",
        tag_ids=[outdoors],
    )

    response = isolated_client.get("/api/items?q=engine", cookies=cookies)

    assert response.status_code == 200, response.text
    payload = response.json()
    assert len(payload) == 1
    assert payload[0]["name"] == "Socket wrench"
    assert payload[0]["description"] == "Metric deep socket set for engine work"


def test_items_search_keeps_existing_name_and_tag_matching(isolated_client, isolated_db):
    cookies = auth_cookies_isolated(isolated_db, "items_search_existing@example.com", role="admin")
    workshop = _create_tag(isolated_db, "Workshop")
    electronics = _create_tag(isolated_db, "Electronics")

    _create_item(
        isolated_client,
        cookies,
        name="Hex driver",
        description="Bench drawer",
        tag_ids=[workshop],
    )
    _create_item(
        isolated_client,
        cookies,
        name="Travel adapter",
        description="International plug kit",
        tag_ids=[electronics],
    )

    name_response = isolated_client.get("/api/items?q=driver", cookies=cookies)
    tag_response = isolated_client.get("/api/items?q=electronics", cookies=cookies)

    assert name_response.status_code == 200, name_response.text
    assert tag_response.status_code == 200, tag_response.text
    assert [item["name"] for item in name_response.json()] == ["Hex driver"]
    assert [item["name"] for item in tag_response.json()] == ["Travel adapter"]


def _names(client, cookies: dict, q: str, url: str = "/api/items") -> list[str]:
    response = client.get(url, params={"q": q}, cookies=cookies)
    assert response.status_code == 200, response.text
    return [item["name"] for item in response.json()]


def test_items_search_needs_every_word_but_in_any_order_and_any_field(isolated_client, isolated_db):
    cookies = auth_cookies_isolated(isolated_db, "items_search_words@example.com", role="admin")
    tools = _create_tag(isolated_db, "Power tools")
    drill = _create_item(isolated_client, cookies, name="Cordless drill", description="Blue case", tag_ids=[tools])
    _create_item(isolated_client, cookies, name="Cordless phone", description="Blue handset")

    assert _names(isolated_client, cookies, "drill cordless") == ["Cordless drill"]
    assert _names(isolated_client, cookies, "  BLUE   power ") == ["Cordless drill"]
    assert _names(isolated_client, cookies, "cordless") == ["Cordless drill", "Cordless phone"]
    assert _names(isolated_client, cookies, "drill handset") == []

    isolated_client.delete(f"/api/items/{drill}", cookies=cookies)
    assert _names(isolated_client, cookies, "drill blue", "/api/items/deleted") == ["Cordless drill"]


def test_items_search_takes_percent_and_underscore_literally(isolated_client, isolated_db):
    cookies = auth_cookies_isolated(isolated_db, "items_search_wildcards@example.com", role="admin")
    _create_item(isolated_client, cookies, name="Paint 50% grey")
    _create_item(isolated_client, cookies, name="Paint 500 ml")

    assert _names(isolated_client, cookies, "50%") == ["Paint 50% grey"]
    assert _names(isolated_client, cookies, "_") == []


def test_items_search_looks_inside_contents_and_says_what_matched(isolated_client, isolated_db):
    cookies = auth_cookies_isolated(isolated_db, "items_search_contents@example.com", role="admin")
    box = _create_item(isolated_client, cookies, name="Blue box")
    response = isolated_client.patch(
        f"/api/items/{box}",
        json={"contents": [{"name": "Fuses"}, {"name": "Torch", "note": "needs AAA cells"}]},
        cookies=cookies,
    )
    assert response.status_code == 200, response.text

    def match(q: str):
        return [row["contents_match"] for row in isolated_client.get("/api/items", params={"q": q}, cookies=cookies).json()]

    assert match("blue torch") == ["Torch"]
    assert match("aaa") == ["Torch (needs AAA cells)"]
    assert match("blue") == [None]
    assert isolated_client.get("/api/items", cookies=cookies).json()[0]["contents_match"] is None
