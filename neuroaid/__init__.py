import os
from flask import Flask
from flask_sqlalchemy import SQLAlchemy
from flask_login import LoginManager
from flask_socketio import SocketIO
from flask_migrate import Migrate
from config import Config
import logging

# --- Initialize Extensions ---
# We create extension instances here, but we don't configure them yet.
db = SQLAlchemy()
login_manager = LoginManager()
socketio = SocketIO()
migrate = Migrate()

def create_app(config_class=Config):
    """
    The application factory. Creates and configures the Flask app.
    """
    app = Flask(__name__)
    app.config.from_object(config_class)

    # --- Configure Logging ---
    logging.basicConfig(level=logging.INFO)
    app.logger.setLevel(logging.INFO)
    app.logger.info('NeuroAid Application Starting...')

    # --- Initialize Extensions with the App ---
    # Now we bind the extensions to the specific app instance.
    db.init_app(app)
    login_manager.init_app(app)
    migrate.init_app(app, db)
    
    # Configure Flask-Login
    # 'auth.login' is the function name of our login route (in auth.py).
    login_manager.login_view = 'auth.login'
    login_manager.login_message = 'Please log in to access this page.'

    # Initialize SocketIO
    # We pass 'gevent' as the async_mode for stable background tasks
    # and cross-origin (CORS) to allow our JS to talk to our server.
    socketio.init_app(app, async_mode='gevent', cors_allowed_origins="*")

    # --- Register Blueprints (Modularize Routes) ---
    # Blueprints are like "mini-apps" that organize our routes.
    
    from . import auth
    app.register_blueprint(auth.bp)

    from . import routes
    app.register_blueprint(routes.bp)
    
    # Make sure routes are imported *after* app creation
    # to avoid circular imports.
    from . import sockets

    app.logger.info("Application created successfully.")
    
    return app