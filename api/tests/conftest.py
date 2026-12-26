"""
Test configuration. Sets a throw-away SQLite database and assets folder *before* any
app module is imported, so the app never uses the real data file or photos.
"""
import os
import tempfile
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

# IMPORTANT: Set DATABASE_URL BEFORE importing any stowge modules, because
# stowge.db reads the env var at import time to create the engine.
_db_fd, _db_path = tempfile.mkstemp(suffix=".db")
os.close(_db_fd)
os.environ["DATABASE_URL"] = f"sqlite:///{_db_path}"

# Never inherit ASSETS_DIR: it can point at real photos.
_run_dir = tempfile.mkdtemp(prefix="stowge-tests-")
os.environ["ASSETS_DIR"] = os.path.join(_run_dir, "assets")

from stowge import images as _images  # noqa: E402

# The only folders that may hold test assets. pytest's own temporary folder is added below.
_allowed_roots = [os.path.realpath(_run_dir)]
_unsafe_assets_dirs: list[str] = []


def is_test_assets_dir(path: str) -> bool:
    """True when ``path`` is inside (not equal to) a temporary folder of this test run."""
    real = os.path.realpath(path)
    return any(real.startswith(root + os.sep) for root in _allowed_roots)


_real_assets_dir = _images.assets_dir


def _guarded_assets_dir() -> str:
    path = _real_assets_dir()
    if not is_test_assets_dir(path):
        # Raise so that nothing is touched, and remember it in case the app catches the error.
        _unsafe_assets_dirs.append(path)
        raise RuntimeError(f"Tests may not use the assets folder {path!r}")
    return path


# Must happen before the other app modules import assets_dir by name.
_images.assets_dir = _guarded_assets_dir

from fastapi.testclient import TestClient  # noqa: E402

from stowge.auth import SESSION_COOKIE_NAME, create_session, hash_password  # noqa: E402
from stowge.db import get_db  # noqa: E402
from stowge.external_api import external_api_app  # noqa: E402
from stowge.main import app  # noqa: E402
from stowge.models import Base, User  # noqa: E402


# ---------------------------------------------------------------------------
# Shared Test Helpers
# ---------------------------------------------------------------------------

client = TestClient(app, raise_server_exceptions=True)


def make_db() -> Session:
    """Get a fresh database session for tests."""
    return next(get_db())


def create_user(
    db: Session,
    *,
    username: str = "test@example.com",
    password: str = "Secret123!",
    first_name: str = "Test",
    last_name: str = "User",
    role: str = "user",
) -> User:
    """Create a new user in the database."""
    user = User(
        username=username,
        first_name=first_name,
        last_name=last_name,
        password_hash=hash_password(password),
        role=role,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def get_or_create_user(
    username: str,
    *,
    password: str = "Secret123!",
    first_name: str = "Test",
    last_name: str = "User",
    role: str = "user",
) -> User:
    """Get existing user or create if missing."""
    db = make_db()
    user = db.query(User).filter(User.username == username).first()
    if not user:
        user = create_user(
            db,
            username=username,
            password=password,
            first_name=first_name,
            last_name=last_name,
            role=role,
        )
    return user


def valid_session_cookie(username: str, **user_kwargs) -> str:
    """Create a session directly (no HTTP) and return the opaque token."""
    user = get_or_create_user(username, **user_kwargs)
    db = make_db()
    return create_session(user, db)


def auth_cookies(username: str = "test_auth@example.com", **user_kwargs) -> dict:
    """Get auth cookies for a test user."""
    token = valid_session_cookie(username, **user_kwargs)
    return {SESSION_COOKIE_NAME: token}


def write_asset(base_dir: Path, rel_path: str, content: bytes = b"x") -> Path:
    """Write a test asset file to the filesystem."""
    abs_path = base_dir / rel_path
    abs_path.parent.mkdir(parents=True, exist_ok=True)
    abs_path.write_bytes(content)
    return abs_path


# ---------------------------------------------------------------------------
# Pytest Fixtures for Test Isolation
# ---------------------------------------------------------------------------


def pytest_collection_modifyitems(items):
    """Tests marked ``isolated`` run only where a mistake cannot reach anyone's files."""
    if os.environ.get("STOWGE_ISOLATED_TESTS") == "1":
        return
    skip = pytest.mark.skip(reason="runs only in an isolated environment (STOWGE_ISOLATED_TESTS=1)")
    for item in items:
        if item.get_closest_marker("isolated"):
            item.add_marker(skip)


def _stop_if_assets_dir_is_unsafe():
    current = _real_assets_dir()
    if _unsafe_assets_dirs or not is_test_assets_dir(current):
        pytest.exit(f"ASSETS_DIR is outside the test folders: {_unsafe_assets_dirs or current}", returncode=3)


@pytest.fixture(scope="session", autouse=True)
def allow_pytest_tmp_dir(tmp_path_factory):
    _allowed_roots.append(os.path.realpath(tmp_path_factory.getbasetemp()))


@pytest.fixture(autouse=True)
def stop_on_unsafe_assets_dir(allow_pytest_tmp_dir):
    """Stop the whole run, not only one test, when the assets folder is not a test folder."""
    _stop_if_assets_dir_is_unsafe()
    yield
    _stop_if_assets_dir_is_unsafe()


@pytest.fixture(autouse=True)
def clear_client_cookies():
    """
    Clear the shared client's cookie jar before each test.

    Login tests leave a session cookie in the jar. With httpx2 (preferred by
    Starlette's TestClient when installed) the jar cookie wins over per-request
    cookies, so a stale session from an earlier test causes 401s.
    """
    client.cookies.clear()
    yield


@pytest.fixture
def isolated_db():
    """
    Fixture providing a fresh isolated SQLite database for each test.
    Uses in-memory database with StaticPool for fast, isolated test execution.
    """
    # Create a fresh in-memory database for this test
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    
    # Create all tables
    Base.metadata.create_all(engine)
    
    # Create a session factory
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    
    yield TestingSession
    
    # Cleanup after test
    engine.dispose()


@pytest.fixture
def isolated_client(isolated_db):
    """
    Fixture providing a TestClient with isolated database.
    Each test gets a fresh database and fresh app instance.
    """
    def override_get_db():
        db = isolated_db()
        try:
            yield db
        finally:
            db.close()
    
    # Override the get_db dependency
    app.dependency_overrides[get_db] = override_get_db
    external_api_app.dependency_overrides[get_db] = override_get_db
    
    test_client = TestClient(app, raise_server_exceptions=True)
    
    yield test_client
    
    # Clean up dependency overrides
    app.dependency_overrides.clear()
    external_api_app.dependency_overrides.clear()


# Helper functions for isolated database tests
def make_isolated_db(isolated_db):
    """Get a session from the isolated database fixture."""
    return isolated_db()


def get_or_create_user_isolated(isolated_db, username: str, **user_kwargs) -> User:
    """Get or create user in isolated database."""
    db = isolated_db()
    try:
        user = db.query(User).filter(User.username == username).first()
        if not user:
            user = User(
                username=username,
                first_name=user_kwargs.get("first_name", "Test"),
                last_name=user_kwargs.get("last_name", "User"),
                password_hash=hash_password(user_kwargs.get("password", "Secret123!")),
                role=user_kwargs.get("role", "user"),
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        return user
    finally:
        db.close()


def auth_cookies_isolated(isolated_db, username: str = "test_auth@example.com", **user_kwargs) -> dict:
    """Get auth cookies for a test user in isolated database."""
    user = get_or_create_user_isolated(isolated_db, username, **user_kwargs)
    db = isolated_db()
    try:
        token = create_session(user, db)
        return {SESSION_COOKIE_NAME: token}
    finally:
        db.close()
