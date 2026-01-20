from flask import Blueprint, render_template, redirect, url_for, flash, request, send_from_directory, jsonify, current_app
from flask_login import login_required, current_user
from neuroaid import db, socketio
from .models import User, Patient, CareTeam, Photo
from .sockets import get_photo_data, get_patient_room
from .forms import AddPatientForm
from .ml_processing import process_mri_scan
import os
import logging
from werkzeug.utils import secure_filename
from datetime import datetime
import uuid # <-- Make sure this is imported

# Create a 'Blueprint' for our main application routes.
bp = Blueprint('routes', __name__)

@bp.route('/')
def index():
    """
    Serves the main single-page application (SPA) shell.
    All dynamic content will be loaded by app.js.
    """
    # Pass the form so Flask-WTF can render the CSRF token
    form = AddPatientForm()
    return render_template('index.html', form=form)

@bp.route('/dashboard')
@login_required
def professional_dashboard():
    """
    Serves the main SPA shell for logged-in users.
    app.js will detect the logged-in state and show the Professional Portal.
    """
    form = AddPatientForm()
    return render_template('index.html', form=form)

@bp.route('/add_patient', methods=['GET', 'POST'])
@login_required
def add_patient():
    """
    Handles the 'Add New Patient' form (F-C1).
    This is where your ML model (Objective 1) is executed.
    """
    form = AddPatientForm()
    if form.validate_on_submit():
        try:
            # 1. Save the uploaded MRI scan file
            mri_file = form.mri_scan.data
            filename = secure_filename(f"{uuid.uuid4()}_{mri_file.filename}")
            mri_save_path = os.path.join(current_app.config['UPLOAD_FOLDER'], filename)
            mri_file.save(mri_save_path)
            logging.info(f"MRI scan saved to: {mri_save_path}")

            # 2. Run the ML processing pipeline (Objective 1)
            logging.info("Running ML baseline analysis...")
            score, report_text = process_mri_scan(mri_save_path)
            logging.info(f"ML Analysis complete. Score: {score}, Report: {report_text}")

            # 3. Create the new Patient object in the database
            new_patient = Patient(
                full_name=form.full_name.data,
                dob=datetime.strptime(form.dob.data, '%Y-%m-%d'), # <-- Fix from last time
                blood_type=form.blood_type.data,
                allergies=form.allergies.data,
                conditions=form.conditions.data,
                mri_scan_path=filename,
                cognitive_baseline_score=score,
                baseline_report=report_text
            )
            
            # 4. Add the patient to the database
            db.session.add(new_patient)
            
            # 5. --- THIS IS THE FIX ---
            # Create the CareTeam association object to link user and patient
            user = User.query.get(current_user.id)
            association = CareTeam(
                user=user,
                patient=new_patient,
                permissions='admin' # The creator is the admin
            )
            db.session.add(association)
            
            # 6. Commit everything
            db.session.commit()

            logging.info(f"Patient {new_patient.full_name} added with ID {new_patient.public_id} and linked to user {current_user.email}")
            
            if request.headers.get('X-Requested-With') == 'XMLHttpRequest':
                return jsonify({'success': True, 'message': 'Patient added successfully!', 'patient_id': new_patient.id})

            flash('New patient added successfully!', 'success')
            return redirect(url_for('routes.professional_dashboard'))

        except Exception as e:
            db.session.rollback()
            logging.error(f"Error adding patient: {e}")
            if request.headers.get('X-Requested-With') == 'XMLHttpRequest':
                return jsonify({'success': False, 'message': str(e)}), 500
            flash(f'An error occurred while adding the patient: {e}', 'danger')
            
    # If form validation failed
    if request.headers.get('X-Requested-With') == 'XMLHttpRequest' and form.errors:
        return jsonify({'success': False, 'message': 'Validation error', 'errors': form.errors}), 400

    # If GET request or non-ajax form validation failed, show the add patient page
    return render_template('index.html', page_to_include='portal/add_patient.html', form=form)


@bp.route('/get_initial_data')
@login_required
def get_initial_data():
    """
    API endpoint for app.js to fetch all data needed
    when the Professional Portal loads.
    """
    user = User.query.get(current_user.id)
    patients_data = []
    
    # --- THIS IS THE FIX ---
    # We now iterate over the 'care_team_associations' to get the patient
    # and the permissions in one go.
    for assoc in user.care_team_associations:
        patient = assoc.patient
        patients_data.append({
            'id': patient.id,
            'public_id': patient.public_id,
            'full_name': patient.full_name,
            'permissions': assoc.permissions, # Get permissions from the association
        })
        
    return jsonify({
        'user': {
            'email': user.email,
            'role': user.role
        },
        'patients': patients_data
    })

@bp.route('/uploads/<path:filename>')
def serve_file(filename):
    """
    Securely serves uploaded files (MRIs, photos, audio)
    from the UPLOAD_FOLDER.
    """
    return send_from_directory(current_app.config['UPLOAD_FOLDER'], filename)

@bp.route('/upload_photo', methods=['POST'])
@login_required
def upload_photo():
    """
    Handles photo uploads from the Professional Portal.
    (PRD v4.0 - F-C6)
    """
    try:
        patient_id = request.form.get('patient_id')
        description = request.form.get('description')
        
        # Security: Check if user has access to this patient
        user = User.query.get(current_user.id)
        # Find the association
        assoc = next((a for a in user.care_team_associations if a.patient_id == int(patient_id)), None)
        
        if not assoc:
            return jsonify({'success': False, 'message': 'Unauthorized access to this patient.'}), 403

        if 'image' not in request.files or 'audio' not in request.files:
            return jsonify({'success': False, 'message': 'Missing image or audio file.'}), 400
            
        image_file = request.files['image']
        audio_file = request.files['audio']
        
        if image_file.filename == '' or audio_file.filename == '':
            return jsonify({'success': False, 'message': 'No file selected.'}), 400
            
        # Save files
        image_filename = secure_filename(f"img_{uuid.uuid4()}_{image_file.filename}")
        audio_filename = secure_filename(f"aud_{uuid.uuid4()}_{audio_file.filename}")
        
        upload_folder = current_app.config['UPLOAD_FOLDER']
        image_file.save(os.path.join(upload_folder, image_filename))
        audio_file.save(os.path.join(upload_folder, audio_filename))
        
        # Create Photo record
        new_photo = Photo(
            description=description,
            image_path=image_filename,
            audio_path=audio_filename,
            patient_id=int(patient_id)
        )
        db.session.add(new_photo)
        db.session.commit()
        
        # Real-time update
        room = get_patient_room(int(patient_id))
        socketio.emit('photo_update', get_photo_data(int(patient_id)), to=room)
        
        logging.info(f"Photo uploaded for patient {patient_id} by {current_user.email}")
        return jsonify({'success': True, 'message': 'Photo uploaded successfully!'})
        
    except Exception as e:
        logging.error(f"Error uploading photo: {e}")
        return jsonify({'success': False, 'message': str(e)}), 500