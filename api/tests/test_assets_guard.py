"""The test setup must refuse an assets folder that is not a temporary folder of the test run.

These tests only compare paths. They never read, write or delete anything outside tmp_path.
"""
import conftest
import pytest

from stowge import images
from stowge.helpers import maintenance
from stowge.routes import admin, backup, health


@pytest.mark.parametrize("path", ["/", "/assets", "/home", "relative", ""])
def test_other_folders_are_refused(path):
    assert not conftest.is_test_assets_dir(path)


def test_only_folders_inside_the_temporary_folder_are_accepted(tmp_path, tmp_path_factory):
    base = tmp_path_factory.getbasetemp()
    assert conftest.is_test_assets_dir(str(tmp_path))
    assert not conftest.is_test_assets_dir(str(base))
    assert not conftest.is_test_assets_dir(str(base / ".." / ".."))


def test_every_module_uses_the_guarded_folder():
    for module in (images, maintenance, admin, backup, health):
        assert module.assets_dir is conftest._guarded_assets_dir


def test_an_unsafe_folder_raises_and_is_remembered(monkeypatch):
    monkeypatch.setattr(conftest, "_real_assets_dir", lambda: "/not-a-test-folder")
    with pytest.raises(RuntimeError):
        images.assets_dir()
    assert conftest._unsafe_assets_dirs == ["/not-a-test-folder"]
    # This refusal was on purpose, so it must not stop the run.
    conftest._unsafe_assets_dirs.clear()
