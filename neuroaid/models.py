from neuroaid import db, login_manager
from flask_login import UserMixin
from werkzeug.security import generate_password_hash, check_password_hash
from datetime import datetime
import uuid

# This function is used by Flask-Login to reload a user object from the session
@login_manager.user_loader
def load_user(user_id):
    return User.query.get(int(user_id))

# --- NEW: Association Model ---
# This class replaces the simple db.Table
# It's required because we store extra data ("permissions")
class CareTeam(db.Model):
    __tablename__ = 'care_team'
    user_id = db.Column(db.Integer, db.ForeignKey('user.id'), primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey('patient.id'), primary_key=True)
    permissions = db.Column(db.String(100), default='readonly') # e.g., 'admin', 'readonly'

    # Define the relationships *to* User and Patient
    user = db.relationship('User', back_populates='care_team_associations')
    patient = db.relationship('Patient', back_populates='care_team_associations')

# --- Main User Model (Guardian, Doctor, Caregiver) ---
class User(UserMixin, db.Model):
    id = db.Column(db.Integer, primary_key=True)
    email = db.Column(db.String(120), index=True, unique=True, nullable=False)
    password_hash = db.Column(db.String(256))
    role = db.Column(db.String(20), nullable=False) # 'guardian', 'doctor', 'caregiver'

    # This relationship uses the new CareTeam model
    care_team_associations = db.relationship('CareTeam', back_populates='user')
    
    # This is a helper to get the list of patients directly
    @property
    def patients(self):
        return [association.patient for association in self.care_team_associations]

    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        return check_password_hash(self.password_hash, password)

    def __repr__(self):
        return f'<User {self.email} ({self.role})>'

# --- Patient Model ---
class Patient(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    public_id = db.Column(db.String(10), unique=True, nullable=False, index=True,
                          default=lambda: 'P-' + str(uuid.uuid4())[:6].upper()) # Force uppercase
    
    # Basic Info
    full_name = db.Column(db.String(100), nullable=False)
    dob = db.Column(db.DateTime, nullable=False)
    
    # Emergency Medical Info
    blood_type = db.Column(db.String(10))
    allergies = db.Column(db.Text)
    conditions = db.Column(db.Text)
    
    # MRI Baseline (from Objective 1)
    mri_scan_path = db.Column(db.String(256))
    cognitive_baseline_score = db.Column(db.Float)
    baseline_report = db.Column(db.Text)
    
    # Geofence Settings
    safe_zone_center_lat = db.Column(db.Float)
    safe_zone_center_lng = db.Column(db.Float)
    safe_zone_radius = db.Column(db.Float)
    
    # This relationship uses the new CareTeam model
    care_team_associations = db.relationship('CareTeam', back_populates='patient', cascade="all, delete-orphan")

    # This is a helper to get the list of users directly
    @property
    def care_team(self):
        return [association.user for association in self.care_team_associations]

    # Defines one-to-many relationships
    schedule_items = db.relationship('Schedule', back_populates='patient', lazy='dynamic', cascade="all, delete-orphan")
    medications = db.relationship('Medication', back_populates='patient', lazy='dynamic', cascade="all, delete-orphan")
    photos = db.relationship('Photo', back_populates='patient', lazy='dynamic', cascade="all, delete-orphan")
    cognitive_tests = db.relationship('CognitiveTest', back_populates='patient', lazy='dynamic', cascade="all, delete-orphan")

    def __repr__(self):
        return f'<Patient {self.full_name} ({self.public_id})>'
    
    def get_emergency_contacts(self):
        """Helper function to get key contacts for the patient app."""
        contacts = {}
        for association in self.care_team_associations:
            user = association.user
            if user.role == 'guardian':
                contacts['guardian'] = {'email': user.email, 'role': 'Guardian'}
            elif user.role == 'doctor':
                contacts['doctor'] = {'email': user.email, 'role': 'Doctor'}
            elif user.role == 'caregiver':
                contacts['caregiver'] = {'email': user.email, 'role': 'Caregiver'}
        return contacts

# --- Schedule Model ---
class Schedule(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    time = db.Column(db.String(10), nullable=False) # Stored as "HH:MM"
    activity = db.Column(db.String(200), nullable=False)
    icon = db.Column(db.String(50))
    location_url = db.Column(db.String(500))
    
    patient_id = db.Column(db.Integer, db.ForeignKey('patient.id'), nullable=False)
    patient = db.relationship('Patient', back_populates='schedule_items')
    
    logs = db.relationship('ScheduleLog', back_populates='schedule', lazy='dynamic', cascade="all, delete-orphan")

# --- Medication Model ---
class Medication(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), nullable=False)
    dose = db.Column(db.String(50))
    time = db.Column(db.String(10), nullable=False) # "HH:MM"
    photo_path = db.Column(db.String(256))
    notes = db.Column(db.Text)
    
    patient_id = db.Column(db.Integer, db.ForeignKey('patient.id'), nullable=False)
    patient = db.relationship('Patient', back_populates='medications')
    
    logs = db.relationship('MedicationLog', back_populates='medication', lazy='dynamic', cascade="all, delete-orphan")

# --- Medication Log (Adherence Tracking) ---
class MedicationLog(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    timestamp = db.Column(db.DateTime, index=True, default=datetime.utcnow)
    status = db.Column(db.String(20), nullable=False) # 'taken', 'missed', 'skipped'
    
    medication_id = db.Column(db.Integer, db.ForeignKey('medication.id'), nullable=False)
    medication = db.relationship('Medication', back_populates='logs')

# --- Photo Album Model ---
class Photo(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    description = db.Column(db.String(200))
    image_path = db.Column(db.String(256), nullable=False)
    audio_path = db.Column(db.String(256), nullable=False)
    
    patient_id = db.Column(db.Integer, db.ForeignKey('patient.id'), nullable=False)
    patient = db.relationship('Patient', back_populates='photos')

# --- Cognitive Test Model ---
class CognitiveTest(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    timestamp = db.Column(db.DateTime, index=True, default=datetime.utcnow)
    score = db.Column(db.Float, nullable=False)
    test_type = db.Column(db.String(20)) # 'weekly', 'on_demand'
    
    patient_id = db.Column(db.Integer, db.ForeignKey('patient.id'), nullable=False)
    patient = db.relationship('Patient', back_populates='cognitive_tests')

# --- Schedule Log (Activity Tracking) ---
class ScheduleLog(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    timestamp = db.Column(db.DateTime, index=True, default=datetime.utcnow)
    status = db.Column(db.String(20), nullable=False) # 'completed', 'missed'
    
    schedule_id = db.Column(db.Integer, db.ForeignKey('schedule.id'), nullable=False)
    schedule = db.relationship('Schedule', back_populates='logs')