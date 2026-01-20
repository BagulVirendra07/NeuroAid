from neuroaid import create_app, db
from neuroaid.models import ScheduleLog

app = create_app()
with app.app_context():
    try:
        db.create_all()
        print("Database schema updated successfully (ScheduleLog added).")
    except Exception as e:
        print(f"Error updating database: {e}")
