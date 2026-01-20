from flask_wtf import FlaskForm
from wtforms import StringField, PasswordField, SubmitField, SelectField, TextAreaField, TimeField, HiddenField, FloatField
from wtforms.validators import DataRequired, Email, EqualTo, ValidationError, URL, Optional
from flask_wtf.file import FileField, FileAllowed
from .models import User

# --- Authentication Forms ---

class LoginForm(FlaskForm):
    """Form for users to login."""
    email = StringField('Email', validators=[DataRequired(), Email()])
    password = PasswordField('Password', validators=[DataRequired()])
    submit = SubmitField('Login')

class RegistrationForm(FlaskForm):
    """Form for new users to register."""
    email = StringField('Email', validators=[DataRequired(), Email()])
    password = PasswordField('Password', validators=[DataRequired()])
    password2 = PasswordField(
        'Repeat Password', validators=[DataRequired(), EqualTo('password')])
    role = SelectField('Register as', 
                       choices=[('guardian', 'Guardian'), ('doctor', 'Doctor'), ('caregiver', 'Caregiver')],
                       validators=[DataRequired()])
    submit = SubmitField('Register')

    def validate_email(self, email):
        """Check if the email is already registered."""
        user = User.query.filter_by(email=email.data).first()
        if user:
            raise ValidationError('That email is already in use. Please choose a different one.')

# --- Patient Management Forms ---

class AddPatientForm(FlaskForm):
    """Form for Guardians/Doctors to add a new patient (F-C1)."""
    full_name = StringField('Full Name', validators=[DataRequired()])
    dob = StringField('Date of Birth', validators=[DataRequired()], render_kw={"type": "date"})
    
    # Medical Info
    blood_type = StringField('Blood Type')
    allergies = TextAreaField('Allergies (comma-separated)')
    conditions = TextAreaField('Key Medical Conditions (comma-separated)')
    
    # MRI Upload (Objective 1)
    mri_scan = FileField('Upload MRI Scan (NIfTI, DICOM, PNG, JPG)', 
                         validators=[DataRequired(), FileAllowed(['nii', 'dcm', 'png', 'jpg', 'jpeg'], 'Scans only!')])
    
    submit = SubmitField('Add Patient')

# --- In-Portal Management Forms (used by SocketIO) ---
# These forms are simple and will be submitted via JavaScript (AJAX/SocketIO)
# rather than a full page reload, but defining them helps with validation.

class ScheduleForm(FlaskForm):
    """Form to add a schedule item (F-C3, Tab 2)."""
    time = TimeField('Time', validators=[DataRequired()], format='%H:%M')
    activity = StringField('Activity', validators=[DataRequired()])
    icon = StringField('Icon (e.g., "sun")', validators=[Optional()])
    location_url = StringField('Location (Google Maps URL)', validators=[Optional(), URL()])
    submit = SubmitField('Add Schedule')

class MedicationForm(FlaskForm):
    """Form to add a medication (F-C8)."""
    name = StringField('Medication Name', validators=[DataRequired()])
    dose = StringField('Dose', validators=[DataRequired()])
    time = TimeField('Time', validators=[DataRequired()], format='%H:%M')
    notes = TextAreaField('Notes')
    photo = FileField('Photo of Pill', validators=[Optional(), FileAllowed(['jpg', 'png', 'jpeg'], 'Images only!')])
    submit = SubmitField('Add Medication')

class GeofenceForm(FlaskForm):
    """Form to set the geofence (F-C7)."""
    # These fields will be hidden and set by JavaScript when a user clicks on the map
    lat = HiddenField('Latitude', validators=[DataRequired()])
    lng = HiddenField('Longitude', validators=[DataRequired()])
    radius = HiddenField('Radius (meters)', validators=[DataRequired()])
    submit = SubmitField('Set Safe Zone')

class PhotoAlbumForm(FlaskForm):
    """Form to upload photos and audio (F-C3, Tab 3)."""
    description = StringField('Description', validators=[DataRequired()])
    image = FileField('Photo', validators=[DataRequired(), FileAllowed(['jpg', 'png', 'jpeg'], 'Images only!')])
    audio = FileField('Audio Description', validators=[DataRequired(), FileAllowed(['mp3', 'wav', 'm4a'], 'Audio only!')])
    submit = SubmitField('Upload Memory')