"""A backup of a location with a photo or an icon can be restored, with or without the originals."""
import shutil

import pytest
from conftest import write_asset
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from stowge.backup_restore import (BackupError, create_backup_archive,
                                   restore_from_validation,
                                   start_restore_validation)
from stowge.models import Base, Location

# A restore replaces every file in the assets folder.
pytestmark = pytest.mark.isolated


@pytest.fixture
def assets(tmp_path, monkeypatch):
    folder = tmp_path / "assets"
    folder.mkdir()
    monkeypatch.setenv("ASSETS_DIR", str(folder))
    return folder


@pytest.fixture
def db_file(tmp_path):
    return tmp_path / "test.db"


@pytest.fixture
def db(db_file):
    engine = create_engine(f"sqlite:///{db_file}")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    session.add(Location(name="Shelf", photo_path="photo/display.webp", icon_path="icon/display.webp"))
    session.commit()
    yield session
    session.close()
    engine.dispose()


def _write_photos(assets, variants) -> dict:
    files = {f"{folder}/{variant}.webp": f"{folder} {variant}".encode()
             for folder in ("photo", "icon") for variant in variants}
    for rel_path, content in files.items():
        write_asset(assets, rel_path, content)
    return files


def _backup(db, db_file, assets) -> dict:
    return create_backup_archive(
        db=db, db_file=str(db_file), assets_root=str(assets), include_assets=True, backup_name=None, app_version="test",
    )


@pytest.mark.parametrize("variants", [("display", "thumb"), ("display", "thumb", "original")])
def test_location_photos_survive_a_backup_and_restore(db, db_file, assets, variants):
    files = _write_photos(assets, variants)

    backup = _backup(db, db_file, assets)
    assert backup["manifest"]["asset_missing_count"] == 0
    assert backup["manifest"]["asset_included_count"] == len(files)

    db.query(Location).delete()
    db.commit()
    db.close()
    for folder in ("photo", "icon"):
        shutil.rmtree(assets / folder)

    ready = start_restore_validation(backup_path=backup["path"], assets_root=str(assets))
    restore_from_validation(
        validation_tmp_dir=ready["tmp_dir"], db_file=str(db_file), assets_root=str(assets), includes_assets=True,
    )

    assert {rel_path: (assets / rel_path).read_bytes() for rel_path in files} == files
    location = db.query(Location).one()
    assert (location.photo_path, location.icon_path) == ("photo/display.webp", "icon/display.webp")


@pytest.mark.parametrize("lost", ["photo/display.webp", "photo/thumb.webp", "icon/thumb.webp"])
def test_a_lost_location_photo_is_still_reported(db, db_file, assets, lost):
    _write_photos(assets, ("display", "thumb"))
    (assets / lost).unlink()

    backup = _backup(db, db_file, assets)
    assert backup["manifest"]["asset_missing_count"] == 1
    with pytest.raises(BackupError) as error:
        start_restore_validation(backup_path=backup["path"], assets_root=str(assets))
    assert error.value.code == "backup_assets_incomplete"
