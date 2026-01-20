from flask import request, current_app
from flask_login import current_user
from flask_socketio import SocketIO, emit, join_room, leave_room, disconnect
from . import socketio, db
from .models import Patient, User, Schedule, Medication, MedicationLog, CognitiveTest, CareTeam, Photo, ScheduleLog
from datetime import datetime, time
import logging
from geopy.distance import geodesic
import os
import json

# --- In-Memory State Management ---
# We store the *socket session ID (sid)* of connected devices
# to send them targeted messages.

# Maps a patient's public_id (e.g., "P-ab12cd") to their socket sid
# {'P-ab12cd': 'socket_sid_xyz'}
patient_sids = {}

# Maps a professional's user_id to their socket sid
# {1: 'socket_sid_abc', 2: 'socket_sid_def'}
professional_sids = {}

# Maps a patient's public_id to their last known location
# {'P-ab12cd': {'lat': 40.71, 'lng': -74.00, 'timestamp': ...}}
patient_locations = {}

# Maps a patient's public_id to their geofence alert status
# {'P-ab12cd': 'breached'}
patient_alert_status = {}
# ----------------------------------


def get_patient_room(patient_id):
    """Helper to get the unique room name for a patient."""
    return f"patient_{patient_id}"

def check_geofence(patient_public_id, location):
    """
    Checks if a patient's new location has breached their geofence.
    (PRD v4.0 - F-C7, F-C5.3)
    """
    patient = Patient.query.filter_by(public_id=patient_public_id).first()
    if not (patient and patient.safe_zone_center_lat and patient.safe_zone_radius):
        return # No geofence set for this patient

    patient_coords = (location['lat'], location['lng'])
    zone_coords = (patient.safe_zone_center_lat, patient.safe_zone_center_lng)
    
    distance = geodesic(patient_coords, zone_coords).meters
    
    is_outside = distance > patient.safe_zone_radius
    current_status = patient_alert_status.get(patient_public_id, 'inside')
    
    room = get_patient_room(patient.id)

    if is_outside and current_status == 'inside':
        # --- GEOFENCE BREACHED ---
        logging.warning(f"GEOFENCE BREACH: Patient {patient_public_id} is OUTSIDE safe zone.")
        patient_alert_status[patient_public_id] = 'breached'
        alert_data = {
            'patient_name': patient.full_name,
            'location': location,
            'message': f"ALERT: {patient.full_name} has left their safe zone!"
        }
        # Send alert to all professionals in this patient's room
        socketio.emit('geofence_alert', alert_data, to=room)
        
    elif not is_outside and current_status == 'breached':
        # --- PATIENT RETURNED ---
        logging.info(f"GEOFENCE OK: Patient {patient_public_id} has RETURNED to safe zone.")
        patient_alert_status[patient_public_id] = 'inside'
        alert_data = {
            'patient_name': patient.full_name,
            'location': location,
            'message': f"OK: {patient.full_name} is back inside their safe zone."
        }
        socketio.emit('geofence_alert', alert_data, to=room)

        # ================= MANUAL GEOFENCE TEST (SVKM DHULE) =================

def manual_geofence_check_svkm(patient_lat, patient_lng):
    """
    Manual check using SVKM Dhule as safe zone
    """
    # SVKM Dhule safe zone center
    geofence_center_lat = 20.9042
    geofence_center_lng = 74.7682
    safe_radius = 100  # meters

    patient_coords = (patient_lat, patient_lng)
    zone_coords = (geofence_center_lat, geofence_center_lng)

    distance = geodesic(patient_coords, zone_coords).meters

    if distance > safe_radius:
        status = "OUTSIDE"
    else:
        status = "INSIDE"

    logging.info(
        f"MANUAL TEST → Patient ({patient_lat}, {patient_lng}) is {status} "
        f"(Distance: {distance:.2f} meters)"
    )

    return status

# =====================================================================




# --- Socket Event Handlers ---

@socketio.on('connect')
def handle_connect():
    """A new client (browser or patient app) connected."""
    logging.info(f"Client connected: {request.sid}")

@socketio.on('disconnect')
def handle_disconnect():
    """A client disconnected. Clean up our in-memory mappings."""
    logging.info(f"Client disconnected: {request.sid}")
    
    # Check if it was a patient and remove them
    for pub_id, sid in list(patient_sids.items()):
        if sid == request.sid:
            del patient_sids[pub_id]
            patient_locations.pop(pub_id, None)
            patient_alert_status.pop(pub_id, None)
            logging.info(f"Patient app {pub_id} disconnected.")
            break
            
    # Check if it was a professional and remove them
    for user_id, sid in list(professional_sids.items()):
        if sid == request.sid:
            del professional_sids[user_id]
            logging.info(f"Professional user {user_id} disconnected.")
            break

@socketio.on('patient_mood_update')
def handle_patient_mood(data):
    public_id = data.get('public_id')
    mood = data.get('mood')
    logging.info(f"Patient {public_id} updated mood to: {mood}")
    # Optional: notify caregiver
    patient = Patient.query.filter_by(public_id=public_id).first()
    if patient:
        emit('mood_log_update', {'mood': mood, 'time': datetime.now().strftime("%H:%M")}, room=get_patient_room(patient.id))

@socketio.on('register_patient')
def handle_register_patient(data):
    """
    Event for the PATIENT APP to identify itself.
    (PRD v4.0 - F-P1)
    """
    patient_public_id = data.get('public_id')
    patient = Patient.query.filter_by(public_id=patient_public_id).first()
    
    if patient:
        # 1. Store the patient's socket ID for direct messaging
        patient_sids[patient_public_id] = request.sid
        
        # 2. Add the patient to their own "room"
        join_room(get_patient_room(patient.id))
        
        logging.info(f"Patient app {patient_public_id} (SID: {request.sid}) registered and joined room.")
        logging.info(f"Current patient_sids: {patient_sids}")
        
        # 3. Send all initial data to the patient app
        emit('initial_data', get_all_patient_data(patient.id))
    else:
        logging.warning(f"Invalid Patient ID {patient_public_id} from SID {request.sid}. Disconnecting.")
        emit('error', {'message': 'Invalid Patient ID.'})
        disconnect()

@socketio.on('register_professional')
def handle_register_professional():
    """
    Event for the PROFESSIONAL PORTAL (Guardian, Doctor) to identify itself
    after logging in via Flask-Login.
    """
    if not current_user.is_authenticated:
        logging.warning(f"Unauthenticated professional (SID: {request.sid}) tried to register. Disconnecting.")
        disconnect()
        return

    # Store the professional's socket ID for direct messaging
    professional_sids[current_user.id] = request.sid
    logging.info(f"Professional user {current_user.email} (SID: {request.sid}) registered.")

@socketio.on('join_patient_room')
def handle_join_patient_room(data):
    """
    Event for a Professional to "watch" a specific patient.
    (PRD v4.0 - F-C3)
    """
    if not current_user.is_authenticated:
        return disconnect()
        
    patient_id = data.get('patient_id')
    patient = Patient.query.get(patient_id)
    
    # Security Check: Does this user have permission for this patient?
    if patient and patient in current_user.patients:
        room = get_patient_room(patient.id)
        join_room(room)
        logging.info(f"Professional {current_user.email} joined room: {room}")
        
        # Send all current data for this patient to this professional
        emit('initial_data', get_all_patient_data(patient.id))
    else:
        logging.warning(f"Unauthorized attempt by {current_user.email} to join room for patient {patient_id}.")
        emit('error', {'message': 'Unauthorized'})

@socketio.on('leave_patient_room')
def handle_leave_patient_room(data):
    """Event for a Professional to "stop watching" a patient."""
    if not current_user.is_authenticated:
        return
        
    patient_id = data.get('patient_id')
    room = get_patient_room(patient_id)
    leave_room(room)
    logging.info(f"Professional {current_user.email} left room: {room}")

# --- REAL-TIME DATA EVENTS ---

@socketio.on('location_update')
def handle_location_update(data):
    """
    Received from PATIENT APP.
    (PRD v4.0 - F-P6, F-C7)
    """
    patient_public_id = data.get('public_id')
    location = data.get('location')
    
    if not (patient_public_id in patient_sids and location):
        return

    # 1. Store the location
    patient_locations[patient_public_id] = location
    patient = Patient.query.filter_by(public_id=patient_public_id).first()
    room = get_patient_room(patient.id)

    # 2. Broadcast the location to all professionals in the room
    emit('location_update', location, to=room)
    
    # 3. Check for geofence breach
    check_geofence(patient_public_id, location)


@socketio.on('set_geofence')
def handle_set_geofence(data):
    """
    Received from PROFESSIONAL PORTAL.
    (PRD v4.0 - F-C7)
    """
    if not current_user.is_authenticated: return
    
    patient_id = data.get('patient_id')
    patient = Patient.query.get(patient_id)
    
    # Security Check
    if not (patient and patient in current_user.patients):
        return emit('error', {'message': 'Unauthorized'})

    # Update the patient's database record with the new geofence
    patient.safe_zone_center_lat = data.get('lat')
    patient.safe_zone_center_lng = data.get('lng')
    patient.safe_zone_radius = data.get('radius')
    db.session.commit()
    
    logging.info(f"Geofence updated for Patient {patient.id} by {current_user.email}")
    emit('data_updated', {'type': 'geofence', 'data': data}, to=request.sid)

@socketio.on('update_patient_info')
def handle_update_patient_info(data):
    """
    Received from PROFESSIONAL PORTAL.
    (PRD v4.0 - F-C2)
    """
    if not current_user.is_authenticated: return
    
    patient_id = data.get('patient_id')
    patient = Patient.query.get(patient_id)
    
    # Security Check
    if not (patient and patient in current_user.patients):
        return emit('error', {'message': 'Unauthorized'})

    # Update info
    patient.full_name = data.get('full_name')
    dob_str = data.get('dob')
    if dob_str:
        try:
            # Handle potential dob being already a datetime or a string
            if isinstance(dob_str, str):
                patient.dob = datetime.strptime(dob_str, '%Y-%m-%d')
        except ValueError:
            pass
            
    patient.blood_type = data.get('blood_type')
    patient.allergies = data.get('allergies')
    patient.conditions = data.get('conditions')
    
    db.session.commit()
    
    logging.info(f"Patient info updated for {patient.full_name} by {current_user.email}")
    
    # Broadcast to patient's room
    from .sockets import get_patient_room # Just to be safe with scope, though it should be global
    room = get_patient_room(patient.id)
    emit('info_update', get_info_data(patient), to=room)
    emit('data_updated', {'type': 'info', 'data': data}, to=request.sid)

@socketio.on('add_schedule_item')
def handle_add_schedule_item(data):
    """
    Received from PROFESSIONAL PORTAL.
    (PRD v4.0 - F-C3, Tab 2)
    """
    if not current_user.is_authenticated: return
    
    patient_id = data.get('patient_id')
    patient = Patient.query.get(patient_id)
    if not (patient and patient in current_user.patients):
        return emit('error', {'message': 'Unauthorized'})

    # Create new schedule item
    new_item = Schedule(
        time=data['item']['time'],
        activity=data['item']['activity'],
        icon=data['item']['icon'],
        location_url=data['item']['location_url'],
        patient_id=patient.id
    )
    db.session.add(new_item)
    db.session.commit()
    
    # Send the *full* updated list to all clients in the room
    room = get_patient_room(patient.id)
    emit('schedule_update', get_schedule_data(patient.id), to=room)

@socketio.on('delete_schedule_item')
def handle_delete_schedule_item(data):
    """Received from PROFESSIONAL PORTAL."""
    if not current_user.is_authenticated: return
    
    item_id = data.get('item_id')
    item = Schedule.query.get(item_id)
    if not item:
        return emit('error', {'message': 'Item not found'})
    
    patient = item.patient
    # Security Check
    if not (patient and patient in current_user.patients):
        return emit('error', {'message': 'Unauthorized'})

    db.session.delete(item)
    db.session.commit()
    
    # Send the *full* updated list to all clients in the room
    room = get_patient_room(patient.id)
    emit('schedule_update', get_schedule_data(patient.id), to=room)

@socketio.on('schedule_completed')
def handle_schedule_completed(data):
    """
    Received from PATIENT APP.
    Patient marks a schedule activity as finished.
    """
    patient_public_id = data.get('public_id')
    schedule_id = data.get('schedule_id')
    
    patient = Patient.query.filter_by(public_id=patient_public_id).first()
    schedule_item = Schedule.query.get(schedule_id)
    
    if not (patient and schedule_item and schedule_item.patient_id == patient.id):
        return emit('error', {'message': 'Invalid schedule data'})
    
    # Log the completion
    log_entry = ScheduleLog(
        status='completed',
        schedule_id=schedule_item.id
    )
    db.session.add(log_entry)
    db.session.commit()
    
    logging.info(f"Schedule item {schedule_id} marked as 'completed' for patient {patient_public_id}")
    
    # Send updated data to all professionals in the room
    room = get_patient_room(patient.id)
    emit('schedule_update', get_schedule_data(patient.id), to=room)
    # Also update reports
    emit('reports_update', get_reports_data(patient.id), to=room)


@socketio.on('add_medication')
def handle_add_medication(data):
    """
    Received from PROFESSIONAL PORTAL.
    (PRD v4.0 - F-C8)
    """
    if not current_user.is_authenticated: return
    
    patient_id = data.get('patient_id')
    patient = Patient.query.get(patient_id)
    if not (patient and patient in current_user.patients):
        return emit('error', {'message': 'Unauthorized'})

    # TODO: Handle file upload for medication photo
    
    new_med = Medication(
        name=data['item']['name'],
        dose=data['item']['dose'],
        time=data['item']['time'],
        notes=data['item']['notes'],
        patient_id=patient.id
    )
    db.session.add(new_med)
    db.session.commit()
    
    # Send the *full* updated list to all clients in the room
    room = get_patient_room(patient.id)
    emit('medication_update', get_medication_data(patient.id), to=room)

@socketio.on('medication_taken')
def handle_medication_taken(data):
    """
    Received from PATIENT APP.
    (PRD v4.0 - F-P7.5)
    """
    patient_public_id = data.get('public_id')
    medication_id = data.get('medication_id')
    
    patient = Patient.query.filter_by(public_id=patient_public_id).first()
    medication = Medication.query.get(medication_id)
    
    if not (patient and medication and medication.patient_id == patient.id):
        return emit('error', {'message': 'Invalid medication data'})
    
    # Log the adherence
    log_entry = MedicationLog(
        status='taken',
        medication_id=medication.id
    )
    db.session.add(log_entry)
    db.session.commit()
    
    logging.info(f"Medication {medication_id} logged as 'taken' for patient {patient_public_id}")
    
    # Send the updated log to all professionals
    room = get_patient_room(patient.id)
    emit('medication_log_update', get_medication_log_data(patient.id), to=room)

@socketio.on('pro_medication_taken')
def handle_pro_medication_taken(data):
    """
    Received from PROFESSIONAL PORTAL.
    Allows a caregiver to manually verify medication was taken.
    """
    if not current_user.is_authenticated: return
    
    patient_id = data.get('patient_id')
    medication_id = data.get('medication_id')
    
    patient = Patient.query.get(patient_id)
    medication = Medication.query.get(medication_id)
    
    if not (patient and medication and medication.patient_id == patient.id):
        return emit('error', {'message': 'Invalid medication data'})
    
    # Security Check
    if not (patient in current_user.patients):
        return emit('error', {'message': 'Unauthorized'})

    # Log the adherence
    log_entry = MedicationLog(
        status='taken',
        medication_id=medication.id
    )
    db.session.add(log_entry)
    db.session.commit()
    
    logging.info(f"Medication {medication_id} logged as 'taken' by Professional {current_user.email}")
    
    # Broadcast updated data to all in room
    room = get_patient_room(patient.id)
    emit('medication_log_update', get_medication_log_data(patient.id), to=room)
    # Also update the patient app directly if they are connected
    emit('medication_update', get_medication_data(patient.id), to=room)

@socketio.on('trigger_test')
def handle_trigger_test(data):
    """
    Received from PROFESSIONAL PORTAL.
    (PRD v4.0 - F-P5.1)
    """
    if not current_user.is_authenticated: return
    
    patient_id = data.get('patient_id')
    patient = Patient.query.get(patient_id)
    if not (patient and patient in current_user.patients):
        return emit('error', {'message': 'Unauthorized'})
        
    # Find the patient's socket ID
    patient_sid = patient_sids.get(patient.public_id)
    if patient_sid:
        logging.info(f"Sending 'on_demand_test' trigger to patient {patient.public_id} (SID: {patient_sid})")
        emit('on_demand_test', {'message': 'Your doctor has requested a cognitive check-in.'}, to=patient_sid)
    else:
        logging.warning(f"Could not trigger test: Patient {patient.public_id} is not connected.")
        logging.warning(f"Current patient_sids: {patient_sids}")
        emit('error', {'message': 'Patient device is not connected.'}, to=request.sid)

@socketio.on('submit_test')
def handle_submit_test(data):
    """
    Received from PATIENT APP.
    (PRD v4.0 - F-P5.4)
    """
    patient_public_id = data.get('public_id')
    score = data.get('score') # In a real app, this would be a complex JSON of answers
    
    patient = Patient.query.filter_by(public_id=patient_public_id).first()
    if not (patient and score is not None):
        return emit('error', {'message': 'Invalid test data'})
        
    # Save the test result to the database
    new_test = CognitiveTest(
        score=float(score),
        test_type=data.get('test_type', 'on_demand'),
        patient_id=patient.id
    )
    db.session.add(new_test)
    db.session.commit()
    
    logging.info(f"Cognitive test score {score} logged for patient {patient_public_id}")
    
    # Push the new report data to all professionals
    room = get_patient_room(patient.id)
    emit('reports_update', get_reports_data(patient.id), to=room)
    
    # TODO: Trigger email notification (F-C5.2)
    # This would be a background task, e.g., send_test_report_email.delay(patient.id, new_test.id)


# --- Data Serializer Functions ---
# These functions query the database and format the data as JSON
# to be sent to the frontend.

def get_all_patient_data(patient_id):
    """Gathers all data for a patient into one JSON object."""
    patient = Patient.query.get(patient_id)
    if not patient:
        return {}
    
    return {
        'info': get_info_data(patient),
        'location': patient_locations.get(patient.public_id),
        'schedule': get_schedule_data(patient_id),
        'medications': get_medication_data(patient_id),
        'med_logs': get_medication_log_data(patient_id),
        'schedule_logs': get_schedule_log_data(patient_id),
        'photos': get_photo_data(patient_id),
        'reports': get_reports_data(patient_id),
        'geofence': {
            'lat': patient.safe_zone_center_lat,
            'lng': patient.safe_zone_center_lng,
            'radius': patient.safe_zone_radius,
            'status': patient_alert_status.get(patient.public_id, 'inside')
        }
    }

def get_info_data(patient):
    """Gets patient info and emergency contacts."""
    return {
        'full_name': patient.full_name,
        'dob': patient.dob.strftime('%Y-%m-%d'),
        'blood_type': patient.blood_type,
        'allergies': patient.allergies,
        'conditions': patient.conditions,
        'contacts': patient.get_emergency_contacts(),
        'mri_path': patient.mri_scan_path,
        'baseline_score': patient.cognitive_baseline_score,
        'baseline_report': patient.baseline_report
    }

def get_schedule_data(patient_id):
    """Gets all schedule items for a patient with completion status."""
    items = Schedule.query.filter_by(patient_id=patient_id).order_by(Schedule.time).all()
    
    # Helper to get the completion status for today
    def is_completed(item_id):
        # TODO: Filter by date
        return ScheduleLog.query.filter_by(schedule_id=item_id, status='completed').first() is not None

    return [
        {
            'id': item.id,
            'time': item.time,
            'activity': item.activity,
            'icon': item.icon,
            'location_url': item.location_url,
            'is_completed': is_completed(item.id)
        } for item in items
    ]

def get_medication_data(patient_id):
    """Gets all medications for a patient."""
    items = Medication.query.filter_by(patient_id=patient_id).order_by(Medication.time).all()
    return [
        {
            'id': item.id,
            'time': item.time,
            'name': item.name,
            'dose': item.dose,
            'notes': item.notes,
            'photo_url': item.photo_path # TODO: This should be a URL
        } for item in items
    ]

def get_medication_log_data(patient_id):
    """Gets medication logs for a patient (e.g., for today)."""
    # TODO: Filter this by date (e.g., today)
    logs = MedicationLog.query.join(Medication).filter(Medication.patient_id == patient_id).all()
    return [
        {
            'id': log.id,
            'medication_id': log.medication_id,
            'status': log.status,
            'timestamp': log.timestamp.isoformat()
        } for log in logs
    ]

def get_schedule_log_data(patient_id):
    """Gets schedule completion logs for a patient."""
    logs = ScheduleLog.query.join(Schedule).filter(Schedule.patient_id == patient_id).all()
    return [
        {
            'id': log.id,
            'schedule_id': log.schedule_id,
            'status': log.status,
            'timestamp': log.timestamp.isoformat()
        } for log in logs
    ]

def get_photo_data(patient_id):
    """Gets all photo album items for a patient."""
    items = Photo.query.filter_by(patient_id=patient_id).all()
    return [
        {
            'id': item.id,
            'description': item.description,
            # Use the /uploads/ route we created in routes.py
            'image_url': f"/uploads/{item.image_path}",
            'audio_url': f"/uploads/{item.audio_path}"
        } for item in items
    ]

def get_reports_data(patient_id):
    """Gets cognitive baseline and all test scores."""
    patient = Patient.query.get(patient_id)
    if not patient:
        return {}
    
    tests = CognitiveTest.query.filter_by(patient_id=patient_id).order_by(CognitiveTest.timestamp.asc()).all()
    test_log = [
        {
            'id': test.id,
            'timestamp': test.timestamp.isoformat(),
            'score': test.score,
            'type': test.test_type
        } for test in tests
    ]
    
    return {
        'baseline_score': patient.cognitive_baseline_score,
        'baseline_report': patient.baseline_report,
        'mri_url': f"/uploads/{patient.mri_scan_path}",
        'test_log': test_log,
        'schedule_adherence': get_schedule_adherence_stats(patient_id)
    }

def get_schedule_adherence_stats(patient_id):
    """Calculates overall schedule adherence percentage."""
    items = Schedule.query.filter_by(patient_id=patient_id).all()
    if not items: return 100
    
    completed_count = 0
    for item in items:
        if ScheduleLog.query.filter_by(schedule_id=item.id, status='completed').first():
            completed_count += 1
            
    return (completed_count / len(items)) * 100