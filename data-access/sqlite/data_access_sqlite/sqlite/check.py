from data_access_sqlite.sqlite.pool import query


def check() -> dict[str, bool]:
    query("SELECT name FROM main.sqlite_schema LIMIT 1")
    return {"ok": True}
