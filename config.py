import os
from dotenv import load_dotenv

# Find the base directory of the project
basedir = os.path.abspath(os.path.dirname(__file__))

# Load environment variables from .env file
load_dotenv(os.path.join(basedir, '.env'))

class Config:
    """
    Set Flask configuration variables from .env file.
    """

    # General Config
    # Get the secret key from the .env file
    SECRET_KEY = os.environ.get('SECRET_KEY') or 'you-will-never-guess'
    
    # Database Config
    # Set the path for the local SQLite database
    SQLALCHEMY_DATABASE_URI = os.environ.get('DATABASE_URL') or \
        'sqlite:///' + os.path.join(basedir, 'app.db')
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    
    # ML Model Config
    # Define the path to your ML models folder
    ML_MODEL_PATH = os.path.join(basedir, 'ml_models')
    
    # Uploads Config
    # Define the path for file uploads (like MRIs)
    # We'll create this folder later in the `routes.py`
    UPLOAD_FOLDER = os.path.join(basedir, 'uploads')
    ALLOWED_EXTENSIONS = {'png', 'jpg', 'jpeg', 'gif', 'nii', 'dcm'} # Allowed scan formats