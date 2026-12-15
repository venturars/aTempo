"""Static checks: the API has no database connection of its own."""

import ast
import tomllib
import unittest
from pathlib import Path

from api_sqlite.config import load_settings

PROJECT_ROOT = Path(__file__).resolve().parents[1]
PACKAGE_DIRECTORY = PROJECT_ROOT / "api_sqlite"
TESTS_DIRECTORY = PROJECT_ROOT / "tests"


def imported_modules(source_file: Path) -> set[str]:
    """Return the top-level module names imported by a Python file."""
    tree = ast.parse(source_file.read_text(encoding="utf-8"))
    modules: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            modules.add(node.module.split(".")[0])
    return modules


def dependency_name(requirement: str) -> str:
    """Return the package name of a requirement such as ``Flask==3.1.2``."""
    for separator in ("==", ">=", "<=", "~=", "[", " ", ";"):
        requirement = requirement.split(separator)[0]
    return requirement.strip().lower()


class StructureTests(unittest.TestCase):
    def test_database_module_is_removed(self) -> None:
        self.assertFalse((PACKAGE_DIRECTORY / "database.py").exists())

    def test_no_module_imports_sqlalchemy(self) -> None:
        python_files = sorted(PACKAGE_DIRECTORY.glob("**/*.py")) + sorted(
            TESTS_DIRECTORY.glob("**/*.py")
        )
        self.assertTrue(python_files)
        for python_file in python_files:
            with self.subTest(file=python_file.relative_to(PROJECT_ROOT)):
                self.assertNotIn("sqlalchemy", imported_modules(python_file))

    def test_dependencies_use_data_access_without_sqlalchemy(self) -> None:
        with (PROJECT_ROOT / "pyproject.toml").open("rb") as pyproject_file:
            pyproject = tomllib.load(pyproject_file)
        dependencies = {
            dependency_name(requirement)
            for requirement in pyproject["project"]["dependencies"]
        }

        self.assertNotIn("sqlalchemy", dependencies)
        self.assertIn("atempo-data-access-sqlite", dependencies)

    def test_settings_have_no_database_url(self) -> None:
        self.assertNotIn("SQLITE_DATABASE_URL", load_settings())


if __name__ == "__main__":
    unittest.main()
