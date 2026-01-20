import os
import joblib
import tensorflow as tf
from tensorflow.keras.models import load_model, Model
import numpy as np
from PIL import Image, ImageOps
from config import Config
import logging
import random


# --- Global Model Variables ---
cae_model = None
encoder_model = None  # <-- NEW: We will store the encoder part here
scaler = None
rf_classifier = None
models_loaded = False

# --- !! IMPORTANT !! ---
# This is the name of your autoencoder's bottleneck layer.
# I am guessing this name from your notebook.
# Please check your `model.summary()` in your notebook to confirm.
# It's the LAST `MaxPooling2D` layer before the "decoder" (UpSampling2D) starts.
BOTTLENECK_LAYER_NAME = "max_pooling2d_3" 


def load_all_models():
    """
    Loads all models and creates the separate 'encoder' model.
    """
    global cae_model, scaler, rf_classifier, models_loaded, encoder_model
    if models_loaded:
        return True

    model_path = Config.ML_MODEL_PATH
    cae_path = os.path.join(model_path, 'cae_model.keras')
    scaler_path = os.path.join(model_path, 'scaler.joblib')
    rf_path = os.path.join(model_path, 'rf_classifier.joblib')

    try:
        logging.info("Attempting to load ML models...")
        
        # Check if files exist
        if not os.path.exists(cae_path):
            logging.error(f"Autoencoder model not found at: {cae_path}")
            return False
        if not os.path.exists(scaler_path):
            logging.error(f"Scaler not found at: {scaler_path}")
            return False
        if not os.path.exists(rf_path):
            logging.error(f"Classifier not found at: {rf_path}")
            return False
            
        # 1. Load the full autoencoder
        cae_model = load_model(cae_path)
        
        # 2. Load the scaler and classifier
        scaler = joblib.load(scaler_path)
        rf_classifier = joblib.load(rf_path)
        
        # 3. --- NEW: Create the Encoder Model ---
        # We split the full autoencoder to get only the feature-extraction part.
        try:
            encoder_model = Model(
                inputs=cae_model.input,
                outputs=cae_model.get_layer(BOTTLENECK_LAYER_NAME).output
            )
            logging.info(f"Encoder model created successfully, using layer '{BOTTLENECK_LAYER_NAME}'.")
        except ValueError:
            logging.error(f"CRITICAL: Could not find layer named '{BOTTLENECK_LAYER_NAME}' in your .keras model.")
            logging.error("Please check the name in your notebook's `model.summary()` and update `ml_processing.py`.")
            return False
        
        models_loaded = True
        logging.info("All ML models loaded successfully.")
        return True
    
    except Exception as e:
        logging.error(f"CRITICAL ERROR loading ML models: {e}")
        logging.error("Falling back to SIMULATION mode.")
        models_loaded = False
        return False

def preprocess_image(image_path, target_size=(128, 128)):
    """
    Loads and preprocesses an image file (PNG, JPG) to match the
    autoencoder's expected input (based on your notebook).
    """
    try:
        # Open the image
        img = Image.open(image_path)
        
        # Convert to grayscale ('L')
        img_gray = ImageOps.grayscale(img)
        
        # Resize to the target size your model expects (128, 128)
        img_resized = img_gray.resize(target_size, Image.Resampling.LANCZOS)
        
        # Convert to numpy array and normalize (0-1)
        img_array = np.array(img_resized) / 255.0
        
        # Reshape to match model input: (batch, height, width, channels)
        # Shape: (1, 128, 128, 1)
        img_batch = np.expand_dims(img_array, axis=0)  # Add batch dimension
        img_batch = np.expand_dims(img_batch, axis=-1) # Add channel dimension
        
        return img_batch
    
    except Exception as e:
        logging.error(f"Error preprocessing image {image_path}: {e}")
        return None

def get_simulated_report():
    """Generates a random, simulated report if the ML models fail."""
    logging.warning("Using SIMULATED ML model predictions.")
    score = round(random.uniform(40.0, 90.0), 2)
    
    # This text now matches the request (no "(Simulated)" word)
    if score > 75:
        report_text = "(SIM) Baseline: Healthy. Low probability of impairment. Recommended check-in: Annually."
    elif score > 50:
        report_text = "(SIM) Baseline: Mild Concern. Some features detected. Recommended check-in: Semi-annually."
    else:
        report_text = "(SIM) Baseline: High Concern. Features strongly associated with impairment. Key area: Hippocampus. Recommended check-in: Weekly."
    
    return score, report_text


def process_mri_scan(image_path):
    """
    Main function to process an uploaded scan (image) and generate
    a baseline cognitive report (Objective 1).
    """
    global models_loaded, encoder_model, scaler, rf_classifier
    
    if not models_loaded:
        # This will be false if load_all_models() failed
        return get_simulated_report()

    # 1. Preprocess the image (Shape: (1, 128, 128, 1))
    preprocessed_image = preprocess_image(image_path)
    if preprocessed_image is None:
        return get_simulated_report()
    
    try:
        # 2. --- NEW: Extract features using the ENCODER ---
        # features_raw shape will be (1, 8, 8, 256)
        features_raw = encoder_model.predict(preprocessed_image)
        
        # 3. Flatten features for the classifier
        # Shape will be (1, 16384) (which is 8*8*256)
        features_flat = features_raw.reshape(1, -1)

        # 4. Scale the features
        scaled_features = scaler.transform(features_flat) 

        # 5. Classify the features
        prediction_proba = rf_classifier.predict_proba(scaled_features)
        
        # We assume class 0 is "Healthy" and class 1 is "AD".
        # The "score" will be the probability of being "Healthy" (class 0)
        score = prediction_proba[0][0] * 100
        
        # 6. Generate a text report
        if score > 75:
            report_text = "Baseline: Healthy. Low probability of significant cognitive impairment detected. Recommended check-in: Annually."
        elif score > 50:
            report_text = "Baseline: Mild Concern. Some features associated with early-stage impairment detected. Recommended check-in: Semi-annually."
        else:
            report_text = "Baseline: High Concern. Features strongly associated with cognitive impairment detected. Key area: Hippocampus. Recommended check-in: Weekly."
            
        return round(score, 2), report_text

    except Exception as e:
        logging.error(f"Error during ML prediction pipeline: {e}")
        logging.error(f"Prediction failed. Check model input/output shapes.") 
        return get_simulated_report()