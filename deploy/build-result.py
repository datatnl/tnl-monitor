"""Turns the test output of a new version into one row for BigQuery (monitor.builds)."""
import datetime, json, os, pathlib

folder = pathlib.Path(os.environ.get("WORKSPACE", "/workspace"))
print(json.dumps({
    "finished_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "version": os.environ["VERSION"],
    "build_id": os.environ["BUILD"],
    "passed": (folder / "tests.exit").read_text().strip() == "0",
    "log": (folder / "tests.log").read_text(errors="replace")[-20000:],
}))
