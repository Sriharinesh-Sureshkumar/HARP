from importlib.metadata import version

import harp


def test_installed_version_matches_code():
    # "harp-haul" is the PyPI name, "harp" is the import name.
    # This fails if the two version numbers drift apart, or if the
    # unrelated PyPI package called "harp" is imported by mistake.
    assert version("harp-haul") == harp.__version__
