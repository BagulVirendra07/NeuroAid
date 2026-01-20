# IMPORTANT: gevent monkey-patching must happen at the VERY top,
# before any other imports (like Flask or logging).
from gevent import monkey
monkey.patch_all()

from neuroaid import create_app, socketio, db
import os
import logging

# Create the Flask app instance using our factory
app = create_app()

if __name__ == '__main__':
    # Use socketio.run() to start the server.
    # This correctly handles both the Flask app and the real-time SocketIO features.
    
    # Create the 'uploads' folder if it doesn't exist
    upload_folder = app.config['UPLOAD_FOLDER']
    if not os.path.exists(upload_folder):
        os.makedirs(upload_folder)
        print(f"Created uploads folder at: {upload_folder}")

    print("SocketIO server running on http://127.0.0.1:5001 ...")

    # CRITICAL FIX:
    # We set debug=False and use_reloader=False because the Werkzeug
    # reloader (which is part of debug=True) is incompatible with gevent
    # and will break all SocketIO connections.
    
socketio.run(app, host='127.0.0.1', port=5001, debug=False, use_reloader=False)
