// --- Global State ---
let socket; // Our connection to the server
let state = {
    currentPage: 'loading',
    currentUser: null,       // Will hold {email, role}
    patientId: null,         // The public_id of the patient app
    patientData: {},       // Holds all data for the currently managed patient
    currentPatientId: null, // The DB ID of the patient being managed
    tts: window.speechSynthesis, // Text-to-Speech engine
    map: null,               // Leaflet map instance for location
    geofenceMap: null,       // Leaflet map instance for geofencing
    geofenceCircle: null,    // The draggable circle on the map
    onboardingStep: 1,       // Current step in the onboarding wizard
    charts: {},              // Store Chart.js instances
};

// --- Page & Modal Navigation ---

/**
 * Shows a specific "page" div and hides all others.
 * @param {string} pageId - The ID of the page to show (e.g., 'page-patient-dashboard')
 */
function showPage(pageId) {
    console.log(`Navigating to ${pageId}`);
    document.querySelectorAll('.page').forEach(page => {
        page.style.display = 'none';
    });
    const targetPage = document.getElementById(pageId);
    if (targetPage) {
        // Check if the page needs flex layout (e.g., for centering or sidebar)
        const needsFlex = targetPage.classList.contains('items-center') ||
            targetPage.classList.contains('justify-center') ||
            targetPage.classList.contains('pro-portal-layout');

        targetPage.style.display = needsFlex ? 'flex' : 'block';
    }
    state.currentPage = pageId;
    // Re-render icons, which get lost on display:none
    if (typeof lucide !== 'undefined') {
        lucide.createIcons();
    }
}

/**
 * Shows a specific modal overlay.
 * @param {string} modalId - The ID of the modal to show (e.g., 'modal-med-reminder')
 */
function showModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.style.display = 'flex';
    }
    if (typeof lucide !== 'undefined') {
        lucide.createIcons();
    }
}

/**
 * Hides a specific modal overlay.
 * @param {string} modalId - The ID of the modal to hide
 */
function hideModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.style.display = 'none';
    }
}

/**
 * Shows a premium pop-up toast notification.
 * @param {string} message - The message to display.
 * @param {string} type - 'success', 'error', or 'info'.
 */
function showToast(message, type = 'error') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `premium-toast toast-${type}`;

    const iconMap = {
        success: 'check-circle',
        error: 'alert-circle',
        info: 'info'
    };

    const titleMap = {
        success: 'Success',
        error: 'Error',
        info: 'Information'
    };

    toast.innerHTML = `
        <div class="toast-icon">
            <i data-lucide="${iconMap[type]}"></i>
        </div>
        <div class="toast-content">
            <h4 class="toast-title">${titleMap[type]}</h4>
            <p class="toast-message">${message}</p>
        </div>
    `;

    container.appendChild(toast);
    if (typeof lucide !== 'undefined') lucide.createIcons();

    // Auto-remove after 5 seconds
    const timeout = setTimeout(() => {
        dismissToast(toast);
    }, 5000);

    toast.onclick = () => {
        clearTimeout(timeout);
        dismissToast(toast);
    };
}

/**
 * Animates and removes a toast.
 */
function dismissToast(toast) {
    toast.classList.add('leaving');
    toast.addEventListener('animationend', () => {
        toast.remove();
    });
}

/**
 * Shows shimmering skeleton loaders in a container.
 */
function showSkeleton(containerId, count = 3) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.setAttribute('data-original-content', container.innerHTML);

    let skeletonHtml = '';
    for (let i = 0; i < count; i++) {
        skeletonHtml += `
            <div class="pro-card skeleton h-32 w-full mb-4"></div>
        `;
    }
    container.innerHTML = skeletonHtml;
}

/**
 * Restores original content or clears skeleton.
 */
function hideSkeleton(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const original = container.getAttribute('data-original-content');
    if (original) {
        container.innerHTML = original;
        container.removeAttribute('data-original-content');
    }
}

// --- Text-to-Speech (TTS) ---

/**
 * Speaks a given text string.
 * @param {string} text - The text to speak.
 */
function speak(text) {
    if (!state.tts || !text) return;
    try {
        state.tts.cancel(); // Stop any previous speech
        const utterance = new SpeechSynthesisUtterance(text);
        state.tts.speak(utterance);
    } catch (e) {
        console.error("TTS Error:", e);
    }
}

/**
 * Attaches a TTS click listener to a button.
 * @param {HTMLElement} btn - The speaker icon button.
 * @param {string} text - The text to speak when clicked.
 */
function addTTSListener(btn, text) {
    if (btn) {
        btn.onclick = (e) => {
            e.stopPropagation(); // Stop click from bubbling up
            speak(text);
        };
    }
}

// --- Page Initialization (Startup) ---

/**
 * Main entry point, called when the DOM is loaded.
 */
function initializeApp() {
    console.log("Initializing NeuroAid App...");

    // Register Service Worker for PWA
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/static/sw.js').then(reg => {
                console.log('Service Worker registered:', reg.scope);
            }).catch(err => {
                console.log('Service Worker registration failed:', err);
            });
        });
    }

    connectSocketIO();
    attachGlobalListeners();

    // --- THIS IS FIX #1 ---
    // This logic is more robust. It checks the URL path to decide what to do,
    // instead of relying on the socket connection.

    const path = window.location.pathname;

    if (path.startsWith('/auth/login') || path.startsWith('/auth/register')) {
        // We are on a Flask-rendered Login or Register page
        showPage('page-auth-wrapper');
    } else if (path.startsWith('/add_patient')) {
        // We are on the Flask-rendered Add Patient page
        // The HTML for this is *not* in index.html, so we find the form.
        const addPatientForm = document.querySelector('form[action="/add_patient"]');
        if (addPatientForm) {
            // This is a bit of a hack to make this page visible
            // We find the parent "page" div in the template it was rendered into.
            const wrapper = addPatientForm.closest('.page');
            if (wrapper) {
                wrapper.style.display = 'block';
                state.currentPage = wrapper.id;
            }
        }
    } else if (path.startsWith('/dashboard')) {
        // We are logged in as a professional. Show the dashboard and fetch data.
        showPage('page-professional-dashboard');
        fetchInitialData(); // <-- This call was missing
    } else {
        // We are on the landing page

        // CHECK FOR PERSISTED PATIENT SESSION
        const storedPatientId = localStorage.getItem('patient_id');
        if (storedPatientId) {
            console.log("Restoring patient session:", storedPatientId);
            state.patientId = storedPatientId;
            showPage('page-patient-dashboard'); // This will trigger socket connection logic in showPage if I move it there, or I need to call it manually.

            // Note: connectSocketIO is called at the start of initializeApp. 
            // We need to ensure the socket registers the patient.
            // Since we just set state.patientId, we should emit registration now.
            // Socket.IO will buffer the packet if not yet connected.
            if (socket) {
                socket.emit('register_patient', { public_id: state.patientId });
            }
        } else {
            showPage('page-index');
        }
    }
    // ----------------------

    if (typeof lucide !== 'undefined') {
        lucide.createIcons();
    }
}

/**
 * Attaches all permanent event listeners for navigation.
 */
function attachGlobalListeners() {
    // --- Patient App Navigation ---
    document.getElementById('btn-show-patient-login').onclick = () => showPage('page-patient-login');
    document.getElementById('btn-patient-login-back').onclick = () => showPage('page-index');

    attachReconnectListener(); // Attach the new button logic

    // Handle patient logout
    const btnPatientLogout = document.getElementById('btn-patient-logout');
    if (btnPatientLogout) {
        btnPatientLogout.onclick = () => {
            state.patientId = null;
            localStorage.removeItem('patient_id');
            window.location.reload(); // Simple way to log out patient
        };
    }

    // Back to dashboard buttons
    document.querySelectorAll('.btn-patient-back').forEach(btn => {
        btn.onclick = () => showPage('page-patient-dashboard');
    });

    // Main patient nav buttons
    const btnShowPhotos = document.getElementById('btn-show-photos');
    if (btnShowPhotos) btnShowPhotos.onclick = () => showPage('page-patient-photos');

    const btnShowCalls = document.getElementById('btn-show-calls');
    if (btnShowCalls) btnShowCalls.onclick = () => showPage('page-patient-calls');

    const btnShowMeds = document.getElementById('btn-show-meds');
    if (btnShowMeds) btnShowMeds.onclick = () => showPage('page-patient-meds');

    document.getElementById('btn-show-emergency').onclick = () => showPage('page-patient-emergency');
    document.getElementById('patient-test-ticker').onclick = () => showPage('page-patient-test');

    // --- Professional Portal Navigation ---
    const backToDashHeader = document.getElementById('btn-manage-back-to-dash-header');
    if (backToDashHeader) backToDashHeader.onclick = () => showPage('page-professional-dashboard');

    const backToDash = document.getElementById('btn-manage-back-to-dash');
    if (backToDash) backToDash.onclick = () => showPage('page-professional-dashboard');

    const backToDashMobile = document.getElementById('btn-manage-back-to-dash-mobile');
    if (backToDashMobile) backToDashMobile.onclick = () => showPage('page-professional-dashboard');

    const btnShowAddPatient = document.getElementById('btn-show-add-patient');
    if (btnShowAddPatient) {
        btnShowAddPatient.onclick = showOnboardingModal;
    }

    // Onboarding Wizard Listeners
    const btnOnboardingNext = document.getElementById('btn-onboarding-next');
    if (btnOnboardingNext) btnOnboardingNext.onclick = nextOnboardingStep;

    const btnOnboardingPrev = document.getElementById('btn-onboarding-prev');
    if (btnOnboardingPrev) btnOnboardingPrev.onclick = prevOnboardingStep;

    const onboardingForm = document.getElementById('onboarding-form');
    if (onboardingForm) onboardingForm.onsubmit = handleOnboardingSubmit;

    const inputMriOnboarding = document.getElementById('input-mri-onboarding');
    if (inputMriOnboarding) {
        inputMriOnboarding.onchange = (e) => {
            const fileName = e.target.files[0] ? e.target.files[0].name : "NIfTI, PNG, or JPG (Max 50MB)";
            document.getElementById('mri-filename-onboarding').textContent = fileName;
        };
    }

    // Manage page back buttons
    const btnManageBack = document.getElementById('btn-manage-back-to-dash');
    if (btnManageBack) {
        btnManageBack.onclick = () => {
            socket.emit('leave_patient_room', { patient_id: state.currentPatientId });
            state.currentPatientId = null;
            state.patientData = {};
            showPage('page-professional-dashboard');
        };
    }

    const btnManageBackMobile = document.getElementById('btn-manage-back-to-dash-mobile');
    if (btnManageBackMobile) {
        btnManageBackMobile.onclick = () => {
            socket.emit('leave_patient_room', { patient_id: state.currentPatientId });
            state.currentPatientId = null;
            state.patientData = {};
            showPage('page-professional-dashboard');
        };
    }

    // Attach listeners to all portal tabs
    document.querySelectorAll('.caregiver-tab-btn').forEach(btn => {
        btn.onclick = () => {
            const tabId = btn.id.replace('btn-', ''); // e.g., 'tab-location'
            showCaregiverTab(tabId);
        };
    });

    // --- Form Submissions (SPA Forms only) ---
    // --- Form Submissions (SPA Forms only) ---
    const patientLoginForm = document.getElementById('patient-login-form');
    if (patientLoginForm) patientLoginForm.onsubmit = handlePatientLogin;

    const scheduleForm = document.getElementById('schedule-form');
    if (scheduleForm) scheduleForm.onsubmit = handleScheduleSubmit;

    const medicationForm = document.getElementById('medication-form');
    if (medicationForm) medicationForm.onsubmit = handleMedicationSubmit;

    const geofenceForm = document.getElementById('geofence-form');
    if (geofenceForm) geofenceForm.onsubmit = handleGeofenceSubmit;

    const btnTriggerTest = document.getElementById('btn-trigger-test');
    if (btnTriggerTest) {
        btnTriggerTest.onclick = () => {
            socket.emit('trigger_test', { patient_id: state.currentPatientId });
            showToast("Test trigger sent to patient's device.", false);
        };
    }

    // Mood Tracker Listeners
    document.querySelectorAll('.mood-btn').forEach(btn => {
        btn.onclick = () => {
            const mood = btn.dataset.mood;
            document.querySelectorAll('.mood-btn').forEach(b => b.classList.remove('border-blue-400', 'bg-blue-50', 'scale-110'));
            btn.classList.add('border-blue-400', 'bg-blue-50', 'scale-110');
            showToast(`Glad you are feeling ${mood}!`, false);
            socket.emit('patient_mood_update', { public_id: state.patientId, mood: mood });
        };
    });

    // --- Patient Actions ---
    document.getElementById('btn-start-test').onclick = handleStartTest;
    document.getElementById('btn-med-taken').onclick = handleMedicationTaken;
    document.getElementById('btn-med-taken').onclick = handleMedicationTaken;

    // --- Photo Form Handler ---
    const photoForm = document.getElementById('photo-form');
    if (photoForm) {
        photoForm.onsubmit = handlePhotoSubmit;
    }

    // --- Edit Patient Info ---
    const btnEditInfo = document.getElementById('btn-edit-patient-info');
    if (btnEditInfo) btnEditInfo.onclick = showEditPatientModal;

    const editPatientForm = document.getElementById('edit-patient-form');
    if (editPatientForm) editPatientForm.onsubmit = handleEditPatientSubmit;
}

/**
 * Shows a specific tab in the Professional Portal.
 * @param {string} tabId - The ID of the tab content to show (e.g., 'tab-location')
 */
function showCaregiverTab(tabId) {
    // Hide all contents
    document.querySelectorAll('.caregiver-tab-content').forEach(tab => {
        tab.classList.add('hidden');
    });

    // Reset all buttons
    document.querySelectorAll('.caregiver-tab-btn').forEach(btn => {
        btn.classList.remove('active');
    });

    const activeBtn = document.getElementById('btn-' + tabId);
    if (activeBtn) {
        activeBtn.classList.add('active');
    }

    const content = document.getElementById(tabId);
    if (!content) return;

    // --- Perceived Performance: Show Skeletons ---
    const grid = content.querySelector('.pro-content-grid');
    if (grid) {
        const originalHtml = grid.innerHTML;
        showSkeleton(grid.id || ''); // This helper needs an ID, let's ensure it has one or handle it

        content.classList.remove('hidden');

        setTimeout(() => {
            grid.innerHTML = originalHtml;
            // Reveal actual interactive components
            if (tabId === 'tab-location') initLocationMap();
            if (tabId === 'tab-geofence') initGeofenceMap();
            if (typeof lucide !== 'undefined') lucide.createIcons();
        }, 600);
    } else {
        content.classList.remove('hidden');
        if (tabId === 'tab-location') initLocationMap();
        if (tabId === 'tab-geofence') initGeofenceMap();
        if (typeof lucide !== 'undefined') lucide.createIcons();
    }
}

// --- Socket.IO Connection & Handlers ---

/**
 * Connects to the Socket.IO server and registers all event handlers.
 */
function connectSocketIO() {
    socket = io();

    socket.on('connect', () => {
        console.log('Connected to server with SID:', socket.id);

        // Register the socket *immediately* on connect, depending on the page.
        if (state.currentPage === 'page-professional-dashboard') {
            socket.emit('register_professional');
        }

        // Robust Patient Registration:
        // If we have a patient ID in state OR local storage, re-register!
        // This ensures we stay connected even if on a sub-page (like the Test page).
        const pid = state.patientId || localStorage.getItem('patient_id');
        if (pid) {
            console.log("Auto-registering patient:", pid);
            state.patientId = pid; // Ensure state is synced
            socket.emit('register_patient', { public_id: pid });
            showToast("Connected to Server 🟢", false);

            // Update UI
            updateConnectionStatus(true);
        }
    });

    socket.on('disconnect', () => {
        console.log('Disconnected from server');
        showToast('Disconnected 🔴. Waiting...', true);
        updateConnectionStatus(false);
    });

    socket.on('error', (data) => {
        showToast(data.message || 'An unknown error occurred.');
    });

    // Register all data handlers once
    registerSocketHandlers();
}

function updateConnectionStatus(isConnected) {
    const dot = document.getElementById('connection-status-dot');
    const text = document.getElementById('connection-status-text');
    if (dot && text) {
        if (isConnected) {
            dot.className = "w-4 h-4 rounded-full bg-green-500";
            text.textContent = "Connected";
            text.className = "text-xl font-bold text-green-600";
        } else {
            dot.className = "w-4 h-4 rounded-full bg-red-500 animate-pulse";
            text.textContent = "Disconnected";
            text.className = "text-xl font-bold text-red-600";
        }
    }
}

// Attach listener for the new button
function attachReconnectListener() {
    const btn = document.getElementById('btn-force-reconnect');
    if (btn) {
        btn.onclick = () => {
            const pid = state.patientId || localStorage.getItem('patient_id');
            if (pid) {
                showToast("Forcing Reconnection... 🔄");
                socket.emit('register_patient', { public_id: pid });
            } else {
                showToast("No Patient ID found. Please Log In.", true);
                showPage('page-patient-login');
            }
        };
    }
}

// --- App Handlers Wrapper ---
function registerSocketHandlers() {
    // Prevent duplicate handlers if called multiple times (though io() usually handles this)
    socket.off('initial_data');
    socket.off('initial_dashboard_data');
    socket.off('patient_list_update');
    socket.off('location_update');
    socket.off('geofence_alert');
    socket.off('schedule_update');
    socket.off('medication_update');
    socket.off('medication_log_update');
    socket.off('reports_update');
    socket.off('photo_update');
    socket.off('on_demand_test');

    socket.on('initial_data', (data) => {
        // This is called for BOTH Patient and Professional
        if (state.patientId) {
            // We are a Patient
            console.log("Received initial data for Patient:", data);
            state.patientData = data;
            renderPatientDashboard();
            startPatientServices();
        } else {
            // We are a Professional
            console.log("Received initial data for Professional:", data);
            state.patientData = data;
            renderProfessionalManagePage();
        }
    });

    // --- Professional App Handlers ---
    socket.on('initial_dashboard_data', (data) => {
        // This is the first data a professional gets
        console.log("Received dashboard data:", data);
        state.currentUser = data.user;
        renderProfessionalDashboard(data.patients);
    });

    socket.on('patient_list_update', (patients) => {
        // Server tells us the patient list has changed (e.g., new patient added)
        renderProfessionalDashboard(patients);
    });

    // --- Real-time Data Update Handlers ---
    socket.on('location_update', (location) => {
        state.patientData.location = location;
        if (state.currentPage === 'page-professional-manage-patient') {
            updateLocationMap(location);
        }
    });

    socket.on('geofence_alert', (data) => {
        showToast(data.message, data.status !== 'inside');
        if (state.currentPage === 'page-professional-manage-patient') {
            updateGeofenceStatus(data.status);
        }
    });

    socket.on('schedule_update', (schedule) => {
        console.log("DEBUG: Socket received schedule_update:", schedule);
        state.patientData.schedule = schedule;
        if (state.patientId) {
            renderPatientScheduleTicker();
        }
        if (state.currentPatientId) {
            renderProfessionalScheduleList();
        }
    });

    socket.on('medication_update', (meds) => {
        state.patientData.medications = meds;
        if (state.patientId) {
            renderPatientMedTicker();
        }
        if (state.currentPatientId) {
            renderProfessionalMedication();
        }
    });

    socket.on('medication_log_update', (logs) => {
        state.patientData.med_logs = logs;
        if (state.patientId) {
            renderPatientMedLog();
        }
        if (state.currentPatientId) {
            renderProfessionalMedication();
        }
    });

    socket.on('reports_update', (reports) => {
        state.patientData.reports = reports;
        if (state.currentPatientId) {
            renderProfessionalReports();
        }
    });

    // --- Photo Update ---
    socket.on('photo_update', (photos) => {
        state.patientData.photos = photos;
        if (state.patientId) {
            renderPatientPhotos();
        }
        if (state.currentPatientId) {
            renderProfessionalPhotos();
        }
    });

    // --- Info Update ---
    socket.on('info_update', (data) => {
        console.log("Received info update:", data);
        state.patientData.info = data;
        renderProfessionalInfoTab();
        if (state.patientId) {
            renderPatientEmergencyPage();
        }
    });

    socket.on('on_demand_test', () => {
        if (state.patientId) {
            showPage('page-patient-test');
        }
    });
}


// --- Patient App Logic (F-P#) ---

/**
 * Handles the Patient ID login form.
 * @param {Event} e - Form submit event
 */
function handlePatientLogin(e) {
    e.preventDefault();
    const patientId = document.getElementById('patient-id-input').value; // <-- FIX from last time
    if (!patientId) {
        showToast('Please enter a Patient ID.');
        return;
    }
    state.patientId = patientId;
    localStorage.setItem('patient_id', patientId); // Persist login
    console.log(`Registering as Patient: ${state.patientId}`);
    socket.emit('register_patient', { public_id: state.patientId });
    showPage('page-loading');
}

/**
 * Starts all background services for the Patient app.
 */
function startPatientServices() {
    // Start the clock
    updatePatientTime();
    setInterval(updatePatientTime, 1000); // Update every second

    // Start location reporting
    startLocationReporting();
}

/**
 * Updates the date and time on the patient dashboard.
 */
function updatePatientTime() {
    const now = new Date();
    const dateEl = document.getElementById('patient-date');
    const timeEl = document.getElementById('patient-time');

    const date = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    const time = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

    if (dateEl) {
        if (dateEl.innerText !== date) {
            dateEl.innerHTML = `${date} <span class="tts-btn"><i data-lucide="volume-2" class="w-6 h-6 md:w-10 md:h-10"></i></span>`;
            if (dateEl.querySelector('.tts-btn')) addTTSListener(dateEl.querySelector('.tts-btn'), date);
        }
    }
    if (timeEl) {
        if (timeEl.innerText !== time) {
            timeEl.innerText = time; // Simple text update for time on greeting card
        }
    }

    updateGreeting(now.getHours());
}

/**
 * Updates the greeting text and icon based on the hour of day.
 */
function updateGreeting(hour) {
    const greetingText = document.getElementById('greeting-text');
    const greetingIcon = document.getElementById('greeting-icon');
    if (!greetingText || !greetingIcon) return;

    let text = "Good Morning!";
    let icon = "sun";

    if (hour >= 12 && hour < 17) {
        text = "Good Afternoon!";
        icon = "sun-medium";
    } else if (hour >= 17 && hour < 21) {
        text = "Good Evening!";
        icon = "moon-star";
    } else if (hour >= 21 || hour < 5) {
        text = "Have a Restful Night";
        icon = "moon";
    }

    if (greetingText.innerText !== text) {
        greetingText.innerText = text;
        greetingIcon.setAttribute('data-lucide', icon);
        if (typeof lucide !== 'undefined') lucide.createIcons();
    }
}

/**
 * Starts sending GPS coordinates to the server. (F-P6)
 */
function startLocationReporting() {
    if (!navigator.geolocation) {
        showToast('Geolocation is not supported by this device.');
        return;
    }

    navigator.geolocation.watchPosition(
        (position) => {
            const { latitude, longitude } = position.coords;
            const location = { lat: latitude, lng: longitude, timestamp: new Date().toISOString() };
            socket.emit('location_update', { public_id: state.patientId, location: location });
        },
        (error) => {
            console.error("Geolocation Error:", error.message);
            showToast('Could not get location. Please enable permissions.');
        },
        { enableHighAccuracy: true, maximumAge: 10000, timeout: 5000 }
    );
}

/**
 * Renders the entire Patient Dashboard with initial data.
 */
function renderPatientDashboard() {
    showPage('page-patient-dashboard');
    renderPatientScheduleTicker();
    renderPatientMedTicker();
    renderPatientEmergencyPage(); // Render this in the background
    renderPatientPhotos();        // Render this in the background
    renderPatientCallList();      // Render this in the background
    renderPatientMedLog();        // Render this in the background
}

/**
 * --- THIS IS FIX #2 ---
 * Renders the "Current Event" ticker with correct time logic.
 */
/**
 * --- THIS IS FIX #2 ---
 * Renders the "Current Event" ticker with correct time logic.
 */
function renderPatientScheduleTicker() {
    const container = document.getElementById('patient-schedule-ticker-content');
    const items = state.patientData.schedule || [];

    // console.log("Rendering Patient Schedule List", items);

    if (items.length === 0) {
        container.innerHTML = `<p class="text-2xl text-gray-500">No events scheduled today.</p>`;
        return;
    }

    // Sort by time
    items.sort((a, b) => a.time.localeCompare(b.time));

    let html = '<div class="space-y-4 max-h-[400px] overflow-y-auto">';

    items.forEach(item => {
        let iconName = item.icon || 'circle';
        // Validate icon name
        if (typeof lucide !== 'undefined' && lucide.icons && !lucide.icons[iconName]) {
            iconName = 'circle';
        }

        let mapButton = '';
        if (item.location_url) {
            mapButton = `<a href="${item.location_url}" target="_blank" class="ml-auto bg-blue-100 text-blue-600 p-2 rounded-lg"><i data-lucide="map" class="w-6 h-6"></i></a>`;
        }

        let completeButton = '';
        if (!item.is_completed) {
            completeButton = `
                <button class="btn-mark-schedule-done ml-2 bg-green-100 text-green-600 p-3 rounded-xl hover:bg-green-200 transition-all" data-id="${item.id}">
                    <i data-lucide="check" class="w-6 h-6"></i>
                    <span class="text-sm font-bold block">Done</span>
                </button>
            `;
        } else {
            completeButton = `
                <div class="ml-2 text-green-600 flex flex-col items-center">
                    <i data-lucide="check-circle" class="w-8 h-8"></i>
                    <span class="text-xs font-bold">Finished</span>
                </div>
            `;
        }

        html += `
        <div class="flex items-center bg-gray-50 p-4 rounded-xl border border-gray-100 ${item.is_completed ? 'opacity-60' : ''}">
            <i data-lucide="${iconName}" class="w-10 h-10 md:w-12 md:h-12 text-blue-600 mr-4"></i>
            <div class="flex-1">
                <div class="text-xl md:text-2xl font-bold text-gray-700">${item.time}</div>
                <div class="text-2xl md:text-3xl font-medium text-black">${item.activity}
                    <span class="tts-btn invisible"><i data-lucide="volume-2" class="w-4 h-4"></i></span>
                </div>
            </div>
            <div class="flex items-center gap-2">
                ${mapButton}
                ${completeButton}
            </div>
        </div>
        `;
    });

    html += '</div>';
    container.innerHTML = html;

    // Attach listeners to "Done" buttons
    document.querySelectorAll('.btn-mark-schedule-done').forEach(btn => {
        btn.onclick = () => {
            const id = btn.dataset.id;
            socket.emit('schedule_completed', { public_id: state.patientId, schedule_id: parseInt(id) });
            showToast("Great job! Activity logged.", false);
        };
    });

    // Re-render icons
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * --- THIS IS FIX #2 ---
 * Renders the "Next Medicine" ticker with correct time logic.
 */
function renderPatientMedTicker() {
    const container = document.getElementById('patient-med-ticker-content');
    const items = state.patientData.medications || [];

    const timeToMins = (time) => {
        const [hours, minutes] = time.split(':').map(Number);
        return hours * 60 + minutes;
    };

    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();

    let nextMed = null;

    // Find the *first* item that is in the future
    for (let i = 0; i < items.length; i++) {
        if (timeToMins(items[i].time) > nowMins) {
            nextMed = items[i];
            break;
        }
    }

    if (!nextMed) {
        container.innerHTML = `<p class="text-2xl text-gray-500">No more medications scheduled today.</p>`;
        return;
    }

    container.innerHTML = `
        <div class="flex items-center">
            <i data-lucide="pill" class="w-12 h-12 md:w-16 md:h-16 text-red-500 mr-4 md:mr-6"></i>
            <div>
                <div class="text-2xl md:text-3xl font-bold text-gray-700">${nextMed.time}
                    <span class="tts-btn"><i data-lucide="volume-2" class="w-5 h-5"></i></span>
                </div>
                <div class="text-3xl md:text-4xl font-medium text-black">${nextMed.name}
                    <span class="tts-btn"><i data-lucide="volume-2" class="w-5 h-5"></i></span>
                </div>
            </div>
        </div>
    `;
    addTTSListener(container.querySelectorAll('.tts-btn')[0], nextMed.time);
    addTTSListener(container.querySelectorAll('.tts-btn')[1], nextMed.name);
    if (typeof lucide !== 'undefined') lucide.createIcons();
}
// ----------------------

/**
 * Renders the Emergency Info page. (F-P2)
 */
function renderPatientEmergencyPage() {
    const infoContainer = document.getElementById('patient-emergency-info');
    const contactsContainer = document.getElementById('patient-emergency-contacts');
    const info = state.patientData.info;
    if (!info) return;

    // Calculate age
    const dob = new Date(info.dob);
    const age = Math.abs(new Date(Date.now() - dob.getTime()).getUTCFullYear() - 1970);

    infoContainer.innerHTML = `
        <div class="space-y-6">
            <div class="flex items-center gap-6 p-8 bg-blue-50 rounded-3xl border-2 border-blue-100 shadow-sm">
                <div class="w-24 h-24 bg-blue-600 rounded-2xl flex items-center justify-center text-white shadow-lg">
                    <i data-lucide="user" class="w-12 h-12"></i>
                </div>
                <div>
                    <div class="text-blue-600 text-sm md:text-lg uppercase tracking-widest font-black mb-1">Patient Name</div>
                    <div class="text-3xl md:text-5xl font-bold text-gray-900">${info.full_name}</div>
                </div>
                <button class="tts-btn ml-auto p-4 bg-white rounded-full shadow hover:bg-gray-50 transition-all">
                    <i data-lucide="volume-2" class="w-8 h-8 text-blue-600"></i>
                </button>
            </div>

            <div class="grid grid-cols-2 gap-6">
                <div class="p-8 bg-red-50 rounded-3xl border-2 border-red-100 shadow-sm relative overflow-hidden group">
                    <i data-lucide="droplet" class="absolute -right-4 -bottom-4 w-24 h-24 text-red-200/50 group-hover:scale-110 transition-transform"></i>
                    <div class="text-red-600 text-lg md:text-xl font-bold mb-2">Blood Type</div>
                    <div class="text-4xl md:text-6xl font-black text-red-900">${info.blood_type || 'O+'}</div>
                </div>
                <div class="p-8 bg-orange-50 rounded-3xl border-2 border-orange-100 shadow-sm relative overflow-hidden group">
                    <i data-lucide="calendar" class="absolute -right-4 -bottom-4 w-24 h-24 text-orange-200/50 group-hover:scale-110 transition-transform"></i>
                    <div class="text-orange-600 text-lg md:text-xl font-bold mb-2">Age</div>
                    <div class="text-4xl md:text-6xl font-black text-orange-900">${age}</div>
                </div>
            </div>

            <div class="p-8 bg-yellow-50 rounded-3xl border-2 border-yellow-100 shadow-sm group">
                <div class="flex justify-between items-center mb-4">
                    <div class="text-yellow-700 text-xl md:text-2xl font-black flex items-center gap-3">
                        <i data-lucide="alert-circle" class="w-8 h-8"></i> Allergies
                    </div>
                    <button class="tts-btn p-3 bg-white rounded-full shadow hover:bg-gray-50 transition-all">
                        <i data-lucide="volume-2" class="w-6 h-6 text-yellow-700"></i>
                    </button>
                </div>
                <div class="text-2xl md:text-4xl font-bold text-yellow-900 bg-white/50 p-4 rounded-2xl border border-yellow-200">
                    ${info.allergies || 'No known allergies'}
                </div>
            </div>

            <div class="p-8 bg-purple-50 rounded-3xl border-2 border-purple-100 shadow-sm group">
                <div class="flex justify-between items-center mb-4">
                    <div class="text-purple-700 text-xl md:text-2xl font-black flex items-center gap-3">
                        <i data-lucide="activity" class="w-8 h-8"></i> Medical Conditions
                    </div>
                    <button class="tts-btn p-3 bg-white rounded-full shadow hover:bg-gray-50 transition-all">
                        <i data-lucide="volume-2" class="w-6 h-6 text-purple-700"></i>
                    </button>
                </div>
                <div class="text-2xl md:text-4xl font-bold text-purple-900 bg-white/50 p-4 rounded-2xl border border-purple-200">
                    ${info.conditions || 'None reported'}
                </div>
            </div>
        </div>
    `;

    // Add TTS listeners
    addTTSListener(infoContainer.querySelectorAll('.tts-btn')[0], `This is the emergency information for ${info.full_name}. Birth date is ${info.dob}.`);
    addTTSListener(infoContainer.querySelectorAll('.tts-btn')[1], `Allergies: ${info.allergies || 'None'}`);
    addTTSListener(infoContainer.querySelectorAll('.tts-btn')[2], `Medical conditions: ${info.conditions || 'None'}`);

    contactsContainer.innerHTML = '';
    const contacts = info.contacts || {};
    Object.keys(contacts).forEach(role => {
        const contact = contacts[role];
        const el = document.createElement('div');
        el.className = "group bg-white p-6 md:p-8 rounded-[2rem] border-2 border-gray-100 shadow-md flex items-center gap-6 transition-all hover:border-green-400 hover:shadow-xl";
        el.innerHTML = `
            <div class="w-20 h-20 md:w-28 md:h-28 bg-gradient-to-br from-green-100 to-green-200 rounded-full flex items-center justify-center text-3xl font-black text-green-700 shadow-inner group-hover:scale-110 transition-transform">
                ${contact.email[0].toUpperCase()}
            </div>
            <div class="flex-1">
                <div class="text-gray-400 text-sm md:text-base uppercase tracking-widest font-black mb-1">${contact.role}</div>
                <div class="text-2xl md:text-4xl font-bold text-gray-900 truncate max-w-[200px] md:max-w-xs">${contact.email}</div>
            </div>
            <div class="flex flex-col gap-3">
                <a href="tel:${contact.email}" class="bg-green-600 text-white p-5 rounded-3xl shadow-lg hover:bg-green-700 hover:-translate-y-1 transition-all active:scale-95">
                    <i data-lucide="phone-call" class="w-8 h-8 md:w-10 md:h-10"></i>
                </a>
                <button class="tts-btn p-3 text-gray-300 hover:text-green-600 transition-colors">
                    <i data-lucide="volume-2" class="w-8 h-8"></i>
                </button>
            </div>
        `;
        contactsContainer.appendChild(el);
        addTTSListener(el.querySelector('.tts-btn'), `Contacting your ${contact.role}. Tap the green button to call ${contact.email}.`);
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * Renders the Photo Album page. (F-P3)
 */
function renderPatientPhotos() {
    const gallery = document.getElementById('patient-photo-gallery');
    const photos = state.patientData.photos || [];

    if (photos.length === 0) {
        gallery.innerHTML = `<p class="text-xl text-gray-500">No photos in your album yet.</p>`;
        return;
    }

    gallery.innerHTML = '';
    photos.forEach((photo, index) => {
        const el = document.createElement('div');
        el.className = "group relative bg-white rounded-3xl shadow-xl overflow-hidden transition-all duration-500 hover:shadow-2xl hover:-translate-y-2 animate-fade-in";
        el.style.animationDelay = `${index * 100}ms`;

        el.innerHTML = `
            <div class="aspect-[4/3] md:aspect-square overflow-hidden bg-gray-100">
                <img src="${photo.image_url}" alt="${photo.description}" class="w-full h-full object-cover transition-transform duration-1000 group-hover:scale-110">
            </div>
            
            <!-- Immersion Overlay -->
            <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent flex flex-col justify-end p-6 md:p-10 pointer-events-none">
                <div class="transform translate-y-4 group-hover:translate-y-0 transition-transform duration-500">
                    <h3 class="text-white text-3xl md:text-5xl font-bold mb-3 md:mb-4 leading-tight">${photo.description}</h3>
                    <div class="flex items-center gap-4">
                        <span class="px-4 py-2 bg-white/20 backdrop-blur-md rounded-full text-white text-sm md:text-lg font-bold border border-white/20">
                            A cherished memory
                        </span>
                    </div>
                </div>
            </div>
            
            <!-- Controls (Clickable) -->
            <div class="absolute top-6 right-6 flex flex-col gap-4">
                <button class="tts-btn p-4 bg-white/95 backdrop-blur shadow-2xl rounded-2xl hover:bg-white hover:scale-110 active:scale-95 transition-all text-blue-600">
                    <i data-lucide="volume-2" class="w-10 h-10"></i>
                </button>
                <div class="flex items-center justify-center p-4 bg-blue-600/95 backdrop-blur shadow-2xl rounded-2xl text-white">
                    <i data-lucide="heart" class="w-10 h-10 fill-current animate-pulse"></i>
                </div>
            </div>

            <!-- Custom Playback Bar for Photo Description -->
            <div class="h-1.5 bg-gray-200 w-full overflow-hidden">
                <div class="h-full bg-blue-600 w-0 group-hover:w-full transition-all duration-[3000ms] ease-linear"></div>
            </div>
        `;
        gallery.appendChild(el);
        addTTSListener(el.querySelector('.tts-btn'), `Looking at a photo of ${photo.description}. Tap the heart if this makes you happy.`);
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * Renders the Simple Call page. (F-P4)
 */
function renderPatientCallList() {
    // This is managed in the emergency contacts for this demo
    const callList = document.getElementById('patient-call-list');
    const contacts = state.patientData.info ? state.patientData.info.contacts : {};

    if (!contacts || Object.keys(contacts).length === 0) {
        callList.innerHTML = `<p class="text-xl text-gray-500">No contacts have been added by your guardian yet.</p>`;
        return;
    }

    callList.innerHTML = '';
    Object.keys(contacts).forEach(role => {
        const contact = contacts[role];
        const el = document.createElement('div');
        el.className = "bg-white p-8 rounded-3xl shadow-lg border-2 border-green-50 flex flex-col items-center text-center transition-transform hover:scale-105";

        // Random background color for initials
        const colors = ['bg-blue-100', 'bg-green-100', 'bg-purple-100', 'bg-pink-100', 'bg-yellow-100'];
        const bgColor = colors[Math.floor(Math.random() * colors.length)];

        el.innerHTML = `
            <div class="${bgColor} w-24 h-24 md:w-32 md:h-32 rounded-full flex items-center justify-center text-4xl font-bold mb-6">
                ${contact.email[0].toUpperCase()}
            </div>
            <h2 class="text-3xl font-bold mb-2">${contact.role}</h2>
            <p class="text-xl text-gray-500 mb-6">${contact.email}</p>
            <a href="tel:${contact.email}" class="w-full bg-green-500 text-white py-6 rounded-2xl flex items-center justify-center gap-4 text-2xl font-bold hover:bg-green-600 shadow-md">
                <i data-lucide="phone-call" class="w-8 h-8"></i>
                Call Now
            </a>
            <button class="tts-btn mt-4 p-2 text-gray-400 hover:text-blue-500">
                <i data-lucide="volume-2" class="w-8 h-8"></i>
            </button>
        `;
        callList.appendChild(el);
        addTTSListener(el.querySelector('.tts-btn'), `Contacting your ${contact.role}. Tap the green button to call.`);
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * Renders the "My Medications" log page. (F-P7)
 */
function renderPatientMedLog() {
    const container = document.getElementById('patient-med-log-list');
    const meds = state.patientData.medications || [];
    const logs = state.patientData.med_logs || [];

    if (meds.length === 0) {
        container.innerHTML = `<p class="text-xl text-gray-500">No medications scheduled for today.</p>`;
        return;
    }

    container.innerHTML = '';
    meds.forEach(med => {
        // Find if this med was taken today
        // TODO: This logic should be more robust
        const logEntry = logs.find(log => log.medication_id === med.id);

        let icon, colorClass;
        if (logEntry && logEntry.status === 'taken') {
            icon = 'check-circle-2';
            colorClass = 'bg-green-100 text-green-600';
        } else {
            icon = 'circle-dashed';
            colorClass = 'bg-gray-100 text-gray-500';
        }

        const el = document.createElement('div');
        el.className = `flex items-center p-4 md:p-6 rounded-2xl ${colorClass}`;
        el.innerHTML = `
            <i data-lucide="${icon}" class="w-12 h-12 md:w-16 md:h-16 mr-4 md:mr-6"></i>
            <img src="https://placehold.co/100x100/EEE/333?text=Pill" class="w-12 h-12 md:w-16 md:h-16 rounded-full mr-4 md:mr-6">
            <div>
                <div class="text-xl md:text-3xl font-bold text-gray-700">${med.time}
                    <span class="tts-btn"><i data-lucide="volume-2" class="w-5 h-5"></i></span>
                </div>
                <div class="text-2xl md:text-4xl font-medium text-black">${med.name}
                    <span class="tts-btn"><i data-lucide="volume-2" class="w-5 h-5"></i></span>
                </div>
            </div>
        `;
        container.appendChild(el);
        addTTSListener(el.querySelectorAll('.tts-btn')[0], med.time);
        addTTSListener(el.querySelectorAll('.tts-btn')[1], med.name);
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * Simulates starting a test and sends a score. (F-P5)
 */
function handleStartTest() {
    alert("Test Started... (This is a simulation). Clicking OK will submit a random score.");
    const randomScore = Math.floor(Math.random() * 100);
    socket.emit('submit_test', {
        public_id: state.patientId,
        score: randomScore
    });
    showToast(`Test submitted with score: ${randomScore}`, 'success');
    showPage('page-patient-dashboard');
}

/**
 * Handles the "I've Taken This" button. (F-P7.5)
 */
function handleMedicationTaken() {
    const medId = document.getElementById('btn-med-taken').dataset.medId;
    if (!medId) return;

    socket.emit('medication_taken', {
        public_id: state.patientId,
        medication_id: parseInt(medId)
    });

    hideModal('modal-med-reminder');
    showToast('Medication logged!', 'success');
}

// --- Professional Portal Logic (F-C#) ---

/**
 * Handles the "Upload Photo" form submission.
 * (PRD v4.0 - F-C6)
 */
async function handlePhotoSubmit(e) {
    e.preventDefault();

    if (!state.currentPatientId) {
        showToast('No patient selected.', 'error');
        return;
    }

    const description = document.getElementById('photo-description').value;
    const imageFile = document.getElementById('photo-image').files[0];
    const audioFile = document.getElementById('photo-audio').files[0];

    if (!description || !imageFile || !audioFile) {
        showToast('Please fill in all fields (Desc, Photo, Audio).', 'error');
        return;
    }

    const formData = new FormData();
    formData.append('patient_id', state.currentPatientId);
    formData.append('description', description);
    formData.append('image', imageFile);
    formData.append('audio', audioFile);

    try {
        showToast('Uploading...', 'info');
        const response = await fetch('/upload_photo', {
            method: 'POST',
            body: formData
        });

        const text = await response.text();
        console.log("Server Response:", text); // Debugging: See what the server actually sent

        let result;
        try {
            result = JSON.parse(text);
        } catch (e) {
            console.error("JSON Parse Error. Server sent HTML?", text);
            showToast('Error: Server returned unexpected data. Check console.', 'error');
            return;
        }

        if (result.success) {
            showToast('Photo uploaded successfully!', 'success');
            e.target.reset(); // Clear form
        } else {
            console.error('Server Error:', result.message);
            showToast('Upload failed: ' + result.message, 'error');
        }
    } catch (error) {
        console.error('Error uploading photo:', error);
        showToast('Error: ' + error.message, 'error');
    }
}

/**
 * Fetches the initial dashboard data (patient list) for a logged-in professional.
 */
function fetchInitialData() {
    fetch('/get_initial_data')
        .then(response => {
            if (!response.ok) {
                // If we get a 401 or other error, redirect to login
                window.location.href = '/auth/login';
            }
            return response.json();
        })
        .then(data => {
            if (data.user) { // Check if data is valid
                console.log("Fetched initial data:", data);
                state.currentUser = data.user;
                renderProfessionalDashboard(data.patients);
                showPage('page-professional-dashboard');
                // Now that we're logged in, register our socket
                socket.emit('register_professional');
            } else {
                window.location.href = '/auth/login';
            }
        })
        .catch(err => {
            console.error("Fetch error:", err);
            window.location.href = '/auth/login'; // Kick to login
        });
}

/**
 * Renders the Professional's main dashboard with their list of patients.
 * @param {Array} patients - List of patient objects from the server.
 */
function renderProfessionalDashboard(patients) {
    const container = document.getElementById('professional-patient-list');
    if (!container) return; // We are not on the dashboard page

    // Update Global Stats
    document.getElementById('stat-total-count').textContent = patients.length;
    document.getElementById('stat-total-patients').textContent = patients.length;

    let alertsCount = 0;
    patients.forEach(p => { if (p.alert_status === 'breached') alertsCount++; });
    document.getElementById('stat-active-alerts').textContent = alertsCount;

    // (In a real app, calculate actual adherence and sync count)
    document.getElementById('stat-avg-adherence').textContent = "84%";
    document.getElementById('stat-active-sync').textContent = patients.filter(p => p.is_online).length || Math.floor(patients.length * 0.7);

    if (patients.length === 0) {
        container.innerHTML = `
            <div class="col-span-full flex flex-col items-center justify-center py-20 bg-white/50 rounded-[2.5rem] border-2 border-dashed border-gray-200">
                <div class="w-20 h-20 bg-gray-100 rounded-full flex items-center justify-center mb-4">
                    <i data-lucide="users" class="w-10 h-10 text-gray-300"></i>
                </div>
                <p class="text-xl font-bold text-gray-400">No patients registered yet</p>
                <button onclick="showOnboardingModal()" class="mt-4 text-blue-600 font-bold hover:underline">Add your first patient</button>
            </div>`;
        return;
    }

    // Display stats
    const totalCountEl = document.getElementById('stat-total-count');
    if (totalCountEl) totalCountEl.textContent = patients.length;

    const searchQuery = document.getElementById('patient-search')?.value.toLowerCase() || '';

    container.innerHTML = '';
    const filteredPatients = patients.filter(p =>
        p.full_name.toLowerCase().includes(searchQuery) ||
        p.public_id.toLowerCase().includes(searchQuery)
    );

    if (filteredPatients.length === 0 && patients.length > 0) {
        container.innerHTML = `
            <div class="col-span-full py-20 text-center">
                <p class="text-gray-400 font-bold">No patients match "${searchQuery}"</p>
            </div>`;
        return;
    }

    filteredPatients.forEach((patient, index) => {
        const isBreached = patient.alert_status === 'breached';
        const adherence = patient.adherence || 85;
        const isCritical = adherence < 70 || isBreached;

        // Heartbeat Logic
        let heartbeat = "Stable";
        let heartColor = "text-green-500";
        if (isBreached) { heartbeat = "Crisis: Out of Bounds"; heartColor = "text-red-600 animate-pulse"; }
        else if (adherence < 70) { heartbeat = "Action Required: Low Adherence"; heartColor = "text-amber-500"; }
        else if (!patient.is_online) { heartbeat = "Offline"; heartColor = "text-gray-400"; }

        const el = document.createElement('div');
        el.style.opacity = '0';
        el.style.transform = 'translateY(20px)';
        el.className = `glass-card-pro p-6 rounded-[2.5rem] patient-card-glow relative overflow-hidden group ${isCritical ? 'border-red-100 ring-2 ring-red-50 ring-offset-4' : ''}`;

        el.innerHTML = `
                <!-- Top Section: Identity & Heartbeat -->
                <div class="flex items-center gap-5 mb-6 relative z-10">
                    <div class="relative">
                        <div class="w-20 h-20 rounded-[1.5rem] overflow-hidden bg-gradient-to-br from-blue-50 to-indigo-50 border-2 border-white shadow-md">
                            <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=${patient.full_name}" 
                                 class="w-full h-full object-cover transition-transform group-hover:scale-110 duration-500" 
                                 alt="Avatar">
                        </div>
                        <div class="absolute -bottom-1 -right-1 w-6 h-6 rounded-full border-4 border-white shadow-sm ${patient.is_online ? 'bg-green-500 status-indicator' : 'bg-gray-300'}"></div>
                    </div>
                    <div class="flex-1 min-w-0">
                        <div class="flex items-center justify-between gap-2">
                            <h2 class="text-2xl font-black text-gray-900 truncate tracking-tight group-hover:text-blue-600 transition-colors">${patient.full_name}</h2>
                            <span class="text-[9px] font-black text-blue-600 bg-blue-50 px-2 py-1 rounded-lg border border-blue-100/50">${patient.public_id}</span>
                        </div>
                        <div class="flex items-center gap-2 mt-1">
                            <i data-lucide="activity" class="w-3 h-3 ${heartColor}"></i>
                            <span class="text-[10px] font-black uppercase tracking-widest ${heartColor}">${heartbeat}</span>
                        </div>
                    </div>
                </div>

                <!-- Next Activity Prompt -->
                <div class="mb-6 p-4 bg-gray-50/50 rounded-2xl border border-gray-100 group-hover:bg-white transition-all">
                    <p class="text-[9px] font-black uppercase tracking-[0.2em] text-gray-400 mb-1">Next Activity</p>
                    <div class="flex items-center gap-3">
                        <div class="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shadow-sm">
                            <i data-lucide="clock" class="w-4 h-4"></i>
                        </div>
                        <span class="text-xs font-bold text-gray-700">14:30 - Physician Check-in</span>
                    </div>
                </div>

                <!-- Stats: Adherence Bar -->
                <div class="space-y-3 mb-8 relative z-10">
                    <div class="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-gray-400">
                        <span>Daily Adherence</span>
                        <span class="${adherence < 70 ? 'text-red-600' : 'text-blue-600'}">${adherence}%</span>
                    </div>
                    <div class="w-full h-2.5 bg-gray-100/50 rounded-full overflow-hidden p-[2px] border border-gray-100">
                        <div class="h-full rounded-full relative transition-all duration-1000 ${adherence < 70 ? 'bg-red-500' : 'bg-blue-600'}" style="width: ${adherence}%">
                            <div class="absolute inset-0 shimmer opacity-20"></div>
                        </div>
                    </div>
                </div>

                <!-- Action Section -->
                <div class="relative z-10 pt-2 border-t border-gray-50">
                    <button class="btn-manage-patient w-full bg-gray-900 text-white font-black py-4 rounded-2xl hover:bg-blue-600 transition-all flex items-center justify-center gap-2 group-hover:shadow-xl group-hover:shadow-blue-500/20 active:scale-95" 
                            data-patient-id="${patient.id}" data-patient-name="${patient.full_name}" data-patient-public-id="${patient.public_id}">
                        <span>Manage Hub</span>
                        <i data-lucide="chevron-right" class="w-5 h-5 group-hover:translate-x-1 transition-transform"></i>
                    </button>
                </div>
                <!-- Subtle Grid Background -->
                <div class="absolute inset-0 opacity-[0.03] pointer-events-none" style="background-image: radial-gradient(#000 1px, transparent 1px); background-size: 20px 20px;"></div>
            `;

        container.appendChild(el);

        // Staggered Entrance Animation
        setTimeout(() => {
            el.style.transition = 'all 0.6s cubic-bezier(0.23, 1, 0.32, 1)';
            el.style.opacity = '1';
            el.style.transform = 'translateY(0)';
        }, index * 100);
    });

    // Re-attach listeners
    const searchInput = document.getElementById('patient-search');
    if (searchInput && !searchInput.dataset.listenerAttached) {
        searchInput.oninput = () => renderProfessionalDashboard(patients);
        searchInput.dataset.listenerAttached = "true";
    }

    document.querySelectorAll('.btn-manage-patient').forEach(btn => {
        btn.onclick = () => {
            const patientId = btn.dataset.patientId;
            const patientName = btn.dataset.patientName;
            const publicId = btn.dataset.patientPublicId;
            state.currentPatientId = patientId;

            document.getElementById('manage-patient-name-sidebar').textContent = patientName;
            document.getElementById('manage-patient-name-nav').textContent = patientName;
            document.getElementById('manage-patient-name-header').textContent = patientName;
            document.getElementById('manage-patient-id-header').textContent = publicId;

            socket.emit('join_patient_room', { patient_id: patientId });
            showPage('page-professional-manage-patient');
            showCaregiverTab('tab-info');
        };
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * Renders all data for the "Manage Patient" page.
 */
function renderProfessionalManagePage() {
    renderProfessionalInfoTab();
    renderProfessionalScheduleList();
    renderProfessionalMedication();
    renderProfessionalPhotos();
    renderProfessionalReports();
    // Maps are initialized when their tabs are clicked
}

/**
 * Renders the "Info & Baseline" tab. (F-C1.4, F-C3)
 */
function renderProfessionalInfoTab() {
    const info = state.patientData.info;
    if (!info) return;

    const reportContainer = document.getElementById('mri-report-content');
    if (reportContainer) {
        reportContainer.innerHTML = `
            <div class="relative group rounded-3xl overflow-hidden border border-gray-100 shadow-sm bg-black mb-6">
                <img src="${info.mri_path ? '/uploads/' + info.mri_path : 'https://placehold.co/600x300/1f2937/FFF?text=MRI+Awaiting+Upload'}" 
                     class="w-full h-auto opacity-90 group-hover:scale-105 transition-transform duration-1000 grayscale hover:grayscale-0" alt="Brain Scan">
                <div class="absolute top-4 left-4 flex gap-2">
                    <span class="px-3 py-1 bg-black/60 backdrop-blur rounded-lg text-[10px] font-black text-white uppercase tracking-widest border border-white/10">Full Brain Scan</span>
                    <span class="px-3 py-1 bg-blue-600/80 backdrop-blur rounded-lg text-[10px] font-black text-white uppercase tracking-widest border border-white/10">T1 Weighted</span>
                </div>
            </div>
            
            <div class="space-y-6">
                <div class="flex items-center justify-between p-6 bg-blue-50/50 rounded-2xl border border-blue-100/50">
                    <div>
                        <p class="text-[10px] font-black text-blue-400 uppercase tracking-[0.2em] mb-1">Baseline Cognitive Index</p>
                        <p class="text-3xl font-black text-blue-900">${info.baseline_score || 'Pending'}</p>
                    </div>
                    <div class="w-12 h-12 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-lg">
                        <i data-lucide="brain"></i>
                    </div>
                </div>
                <p class="text-sm font-medium text-gray-600 leading-relaxed italic">
                    "${info.baseline_report || 'Initial analysis pending final verification. System awaiting comprehensive assessment data.'}"
                </p>
            </div>
        `;
    }

    const infoContainer = document.getElementById('mri-patient-info');
    if (infoContainer) {
        infoContainer.innerHTML = `
            <div class="grid grid-cols-2 gap-4">
                <div class="p-4 bg-gray-50/80 rounded-2xl border border-gray-100">
                    <p class="text-[9px] font-black text-gray-400 uppercase mb-1">Birth Identity</p>
                    <p class="text-sm font-bold text-gray-900">${info.dob}</p>
                </div>
                <div class="p-4 bg-gray-50/80 rounded-2xl border border-gray-100">
                    <p class="text-[9px] font-black text-gray-400 uppercase mb-1">Blood Type</p>
                    <p class="text-sm font-bold text-gray-900">${info.blood_type || 'Unknown'}</p>
                </div>
                <div class="p-4 bg-red-50/50 rounded-2xl border border-red-100 col-span-2">
                    <p class="text-[9px] font-black text-red-400 uppercase mb-1">Allergies & Contraindications</p>
                    <p class="text-sm font-bold text-red-900">${info.allergies || 'NONE DECLARED'}</p>
                </div>
                <div class="p-4 bg-amber-50/50 rounded-2xl border border-amber-100 col-span-2">
                    <p class="text-[9px] font-black text-amber-400 uppercase mb-1">Primary Clinical Conditions</p>
                    <p class="text-sm font-bold text-amber-900">${info.conditions || 'None Declared'}</p>
                </div>
                <div class="p-4 bg-blue-900 rounded-2xl text-white col-span-2 flex items-center justify-between">
                    <div>
                        <p class="text-[9px] font-black text-blue-300 uppercase mb-0.5">Primary Emergency Contact</p>
                        <p class="text-sm font-bold">${info.contacts.guardian ? info.contacts.guardian.email : 'N/A'}</p>
                    </div>
                    <i data-lucide="shield-check" class="w-5 h-5 opacity-40 text-white"></i>
                </div>
            </div>
        `;
    }
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * Renders the "Manage Schedule" list.
 */
function renderProfessionalScheduleList() {
    const container = document.getElementById('schedule-list');
    const items = state.patientData.schedule || [];
    container.innerHTML = '';

    if (items.length === 0) {
        container.innerHTML = `<p class="text-gray-500">No schedule items.</p>`;
        return;
    }

    items.forEach(item => {
        let iconName = item.icon || 'star';

        const el = document.createElement('div');
        el.className = "flex items-center justify-between p-4 bg-gray-50/80 rounded-2xl border border-gray-100 hover:bg-white hover:shadow-md transition-all group";
        el.innerHTML = `
                    <div class="flex items-center gap-4">
                        <div class="w-10 h-10 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center shadow-sm">
                            <i data-lucide="${iconName}" class="w-5 h-5"></i>
                        </div>
                        <div class="flex flex-col">
                            <span class="text-sm font-black text-gray-900 tracking-tight">${item.activity}</span>
                            <div class="flex items-center gap-2">
                                <i data-lucide="clock" class="w-3 h-3 text-gray-400"></i>
                                <span class="text-[10px] font-bold text-gray-500 uppercase tracking-widest">${item.time}</span>
                            </div>
                        </div>
                    </div>
                    <button class="btn-delete-schedule w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 transition-all" data-item-id="${item.id}">
                        <i data-lucide="trash-2" class="w-4 h-4"></i>
                    </button>
                    `;
        container.appendChild(el);
    });

    // Add delete listeners
    document.querySelectorAll('.btn-delete-schedule').forEach(btn => {
        btn.onclick = () => {
            if (confirm('Are you sure you want to delete this schedule item?')) {
                socket.emit('delete_schedule_item', { item_id: btn.dataset.itemId });
            }
        };
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * Renders the "Manage Medications" list and log.
 * THIS FUNCTION CONTAINS THE FIX.
 */
function renderProfessionalMedication() {
    const logContainer = document.getElementById('medication-log-list');
    const meds = state.patientData.medications || []; // <-- Read from MEDICATIONS
    const logs = state.patientData.med_logs || [];   // <-- Read from LOGS

    logContainer.innerHTML = '';
    if (meds.length === 0) {
        logContainer.innerHTML = `<p class="text-gray-500">No medications scheduled.</p>`;
        return;
    }

    // Helper to convert "HH:MM" to minutes from midnight
    const timeToMins = (time) => {
        const [hours, minutes] = time.split(':').map(Number);
        return hours * 60 + minutes;
    };
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();

    // Iterate over the master MEDICATION list
    meds.forEach(med => {
        // Find if this med has a log entry
        const logEntry = logs.find(log => log.medication_id === med.id);

        let color, icon, statusText;

        if (logEntry && logEntry.status === 'taken') {
            color = 'green';
            icon = 'check';
            statusText = `Taken at ${new Date(logEntry.timestamp).toLocaleTimeString()}`;
        } else if (timeToMins(med.time) < nowMins) {
            // It's past the time and not taken
            color = 'yellow';
            icon = 'alert-triangle';
            statusText = 'MISSED';
        } else {
            // It's in the future
            color = 'gray';
            icon = 'clock';
            statusText = 'Pending';
        }

        const el = document.createElement('div');
        el.className = `flex items-center justify-between p-4 rounded-2xl border transition-all ${color === 'green' ? 'bg-green-50 border-green-100' : (color === 'yellow' ? 'bg-amber-50 border-amber-100' : 'bg-gray-50 border-gray-100')}`;

        // Add a "Confirm Taken" button for professionals if it's not yet taken
        let actionButton = '';
        if (!logEntry || logEntry.status !== 'taken') {
            actionButton = `
                <button class="btn-pro-mark-taken bg-white text-gray-900 border border-gray-200 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-tight hover:bg-gray-900 hover:text-white transition-all shadow-sm" 
                        data-med-id="${med.id}" data-med-name="${med.name}">
                    Confirm ✓
                </button>
            `;
        }

        el.innerHTML = `
                    <div class="flex items-center gap-4">
                        <div class="w-10 h-10 rounded-xl flex items-center justify-center ${color === 'green' ? 'bg-green-100 text-green-600' : (color === 'yellow' ? 'bg-amber-100 text-amber-600' : 'bg-gray-200 text-gray-500')}">
                            <i data-lucide="${icon}" class="w-5 h-5"></i>
                        </div>
                        <div class="flex flex-col">
                            <div class="flex items-center gap-2">
                                <span class="text-sm font-black text-gray-900">${med.time}</span>
                                <span class="text-sm font-bold text-gray-700">${med.name}</span>
                            </div>
                            <span class="text-[10px] font-black uppercase tracking-widest ${color === 'green' ? 'text-green-600' : (color === 'yellow' ? 'text-amber-600' : 'text-gray-400')}">${statusText}</span>
                        </div>
                    </div>
                    ${actionButton}
                    `;
        logContainer.appendChild(el);
    });

    // Attach listeners to the new "Mark Taken" buttons
    document.querySelectorAll('.btn-pro-mark-taken').forEach(btn => {
        btn.onclick = () => {
            const medId = btn.dataset.medId;
            const medName = btn.dataset.medName;
            if (confirm(`Mark "${medName}" as taken for this patient?`)) {
                socket.emit('pro_medication_taken', {
                    patient_id: state.currentPatientId,
                    medication_id: parseInt(medId)
                });
                showToast(`Logging "${medName}"...`, 'info');
            }
        };
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * Renders the "Manage Photos" list.
 */
function renderProfessionalPhotos() {
    const container = document.getElementById('photo-list');
    const photos = state.patientData.photos || [];
    container.innerHTML = '';

    if (photos.length === 0) {
        container.innerHTML = `<p class="text-gray-500">No photos uploaded.</p>`;
        return;
    }

    photos.forEach(photo => {
        const el = document.createElement('div');
        el.className = "group relative aspect-square rounded-[1.5rem] overflow-hidden border border-gray-100 shadow-sm";
        el.innerHTML = `
                    <img src="${photo.image_url}" class="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110">
                        <div class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-4 opacity-0 group-hover:opacity-100 transition-opacity">
                            <p class="text-white text-[10px] font-black uppercase tracking-widest truncate mb-1">${photo.description}</p>
                            <button class="btn-delete-photo text-red-100 hover:text-red-400 transition-colors" data-item-id="${photo.id}">
                                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                            </button>
                        </div>
                        `;
        container.appendChild(el);
    });
    // Add delete listeners
    document.querySelectorAll('.btn-delete-photo').forEach(btn => {
        btn.onclick = () => {
            if (confirm('Permanently remove this memory?')) {
                socket.emit('delete_photo', { photo_id: btn.dataset.itemId });
            }
        };
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * Renders the "Cognitive Reports" tab.
 */
function renderProfessionalReports() {
    const container = document.getElementById('reports-content');
    const reports = state.patientData.reports;
    if (!reports) {
        container.innerHTML = `<p class="text-gray-500">No reports found.</p>`;
        return;
    }

    const latestScore = reports.test_log.length > 0 ? reports.test_log[reports.test_log.length - 1].score : reports.baseline_score;
    const baseline = reports.baseline_score;
    const diff = latestScore - baseline;
    const trendClass = diff >= 0 ? 'text-green-600 bg-green-50 border-green-100' : 'text-red-600 bg-red-50 border-red-100';
    const trendIcon = diff >= 0 ? 'trending-up' : 'trending-down';

    let testLogHtml = reports.test_log.map((log, idx) => `
        <div class="flex items-center justify-between p-4 bg-gray-50/50 rounded-2xl border border-gray-100/50 group hover:bg-white hover:shadow-md transition-all">
            <div class="flex items-center gap-4">
                <div class="w-10 h-10 rounded-xl bg-white flex items-center justify-center text-gray-400 shadow-sm">
                    <span class="text-[10px] font-black">${idx + 1}</span>
                </div>
                <div>
                    <p class="text-[10px] font-black uppercase tracking-widest text-gray-400">Assessment Date</p>
                    <p class="text-sm font-bold text-gray-700">${new Date(log.timestamp).toLocaleDateString()}</p>
                </div>
            </div>
            <div class="text-right">
                <p class="text-[10px] font-black uppercase tracking-widest text-gray-400">Performance</p>
                <p class="text-lg font-black text-blue-600">${log.score.toFixed(0)} <span class="text-xs text-gray-400">/ 100</span></p>
            </div>
        </div>
    `).reverse().join('');

    container.innerHTML = `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-8 mb-10">
            <!-- Summary Card -->
            <div class="bg-white p-8 rounded-[2.5rem] border border-gray-100 shadow-sm relative overflow-hidden">
                <div class="relative z-10">
                    <h4 class="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400 mb-6 italic">Clinical Baseline Comparison</h4>
                    <div class="flex items-end gap-4 mb-4">
                        <span class="text-6xl font-black text-gray-900 tracking-tighter">${latestScore.toFixed(0)}</span>
                        <div class="flex flex-col mb-2">
                            <span class="text-sm font-black text-gray-400 uppercase tracking-widest">Global Score</span>
                            <div class="flex items-center gap-1.5 ${trendClass} px-2 py-0.5 rounded-full border text-[10px] font-black">
                                <i data-lucide="${trendIcon}" class="w-3 h-3"></i>
                                <span>${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%</span>
                            </div>
                        </div>
                    </div>
                    <p class="text-gray-500 text-sm leading-relaxed max-w-xs font-medium">
                        Patient's cognitive performance is currently <span class="text-gray-900 font-black">${diff >= 0 ? 'above' : 'below'}</span> the initial baseline established on enrollment.
                    </p>
                </div>
                <div class="absolute -right-10 -bottom-10 opacity-[0.03]">
                    <i data-lucide="brain-circuit" class="w-64 h-64 text-blue-900"></i>
                </div>
            </div>

            <!-- Baseline Details -->
            <div class="bg-gray-900 p-8 rounded-[2.5rem] text-white relative overflow-hidden">
                <div class="relative z-10">
                    <h4 class="text-[10px] font-black uppercase tracking-[0.2em] text-blue-400/60 mb-6 italic">Enrollment Assessment</h4>
                    <div class="space-y-6">
                        <div>
                            <p class="text-[10px] font-black uppercase tracking-widest text-gray-500">Initial Baseline Score</p>
                            <p class="text-3xl font-black">${baseline.toFixed(0)} / 100</p>
                        </div>
                        <div class="p-4 bg-white/5 rounded-2xl border border-white/10">
                            <p class="text-xs font-medium text-gray-300 leading-relaxed italic">
                                "The baseline indicates the patient’s primary orientation and cognitive capacity at the start of the program."
                            </p>
                        </div>
                    </div>
                </div>
                <div class="absolute inset-0 opacity-10 pointer-events-none" style="background-image: radial-gradient(#fff 1px, transparent 1px); background-size: 20px 20px;"></div>
            </div>
        </div>

        <div>
            <h4 class="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400 mb-6 flex items-center gap-2">
                <i data-lucide="history" class="w-3 h-3 text-blue-500"></i>
                Detailed Assessment History
            </h4>
            <div class="space-y-3">
                ${testLogHtml || '<div class="text-center py-10 text-gray-400 font-bold">No recovery assessments recorded yet.</div>'}
            </div>
        </div>
    `;

    // Render Graphs
    renderCognitiveChart(reports);
    renderAdherenceChart();
    renderScheduleDisciplineChart(reports);
}

/**
 * Renders the Schedule Discipline doughnut chart.
 */
function renderScheduleDisciplineChart(reports) {
    const ctx = document.getElementById('schedule-adherence-chart');
    if (!ctx) return;

    if (state.charts.schedule) {
        state.charts.schedule.destroy();
    }

    const adherence = reports.schedule_adherence || 0;

    state.charts.schedule = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: ['Completed', 'Pending'],
            datasets: [{
                data: [adherence, 100 - adherence],
                backgroundColor: ['#8b5cf6', '#ddd6fe'], // purple-500, purple-200
                hoverOffset: 4,
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '70%',
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { usePointStyle: true, padding: 20 }
                }
            }
        }
    });
}

/**
 * Renders the Cognitive Progress line chart.
 */
function renderCognitiveChart(reports) {
    const ctx = document.getElementById('cognitive-progress-chart');
    if (!ctx) return;

    // Destroy existing chart if it exists to prevent ghosting
    if (state.charts.cognitive) {
        state.charts.cognitive.destroy();
    }

    const testLog = reports.test_log || [];
    const labels = ['Baseline', ...testLog.map(log => new Date(log.timestamp).toLocaleDateString())];
    const dataPoints = [reports.baseline_score, ...testLog.map(log => log.score)];

    state.charts.cognitive = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'Cognitive Score',
                data: dataPoints,
                borderColor: '#2563eb', // blue-600
                backgroundColor: 'rgba(37, 99, 235, 0.1)',
                borderWidth: 3,
                tension: 0.3,
                fill: true,
                pointBackgroundColor: '#2563eb',
                pointRadius: 5
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(31, 41, 55, 0.8)',
                    padding: 12,
                    titleFont: { size: 14, weight: 'bold' },
                    bodyFont: { size: 13 }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    max: 100,
                    grid: { color: '#f3f4f6' },
                    title: { display: true, text: 'Score' }
                },
                x: {
                    grid: { display: false }
                }
            }
        }
    });
}

/**
 * Renders the Medication Adherence doughnut chart.
 */
function renderAdherenceChart() {
    const ctx = document.getElementById('adherence-chart');
    if (!ctx) return;

    if (state.charts.adherence) {
        state.charts.adherence.destroy();
    }

    const meds = state.patientData.medications || [];
    const logs = state.patientData.med_logs || [];

    // Calculate adherence for today
    // For simplicity, we count how many unique medications have a 'taken' log
    const takenCount = meds.filter(med => logs.some(log => log.medication_id === med.id && log.status === 'taken')).length;
    const missedCount = meds.length - takenCount;

    state.charts.adherence = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: ['Taken', 'Pending/Missed'],
            datasets: [{
                data: [takenCount, missedCount],
                backgroundColor: ['#22c55e', '#ef4444'], // green-500, red-500
                hoverOffset: 4,
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '70%',
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { usePointStyle: true, padding: 20 }
                }
            }
        }
    });
}



function initGeofenceMap() {
    if (state.geofenceMap) {
        state.geofenceMap.invalidateSize();
    } else {
        state.geofenceMap = L.map('map-geofence').setView([40.71, -74.00], 8);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png').addTo(state.geofenceMap);
    }

    // TODO: Add controls to draw/edit the geofence
    // For now, just show the current one
    // --- Click to create/move geofence ---
    state.geofenceMap.on('click', function (e) {
        const { lat, lng } = e.latlng;
        const radius = parseInt(document.getElementById('geofence-radius-input').value) || 200;

        if (!state.geofenceCircle) {
            // Create a new draggable circle
            state.geofenceCircle = L.circle([lat, lng], {
                color: 'blue',
                fillColor: '#1E90FF',
                fillOpacity: 0.3,
                radius: radius
            }).addTo(state.geofenceMap);
        } else {
            // Move existing circle and update radius
            state.geofenceCircle.setLatLng([lat, lng]);
            state.geofenceCircle.setRadius(radius);
        }

        // Update hidden inputs
        document.getElementById('geofence-lat').value = lat;
        document.getElementById('geofence-lng').value = lng;
        document.getElementById('geofence-radius').value = radius;

        showToast(`Selected position: ${lat.toFixed(5)}, ${lng.toFixed(5)}. Click 'Set Safe Zone' to save.`, 'info');
    });

    // Handle radius input change to update circle live
    document.getElementById('geofence-radius-input').oninput = (e) => {
        const radius = parseInt(e.target.value);
        if (state.geofenceCircle && !isNaN(radius)) {
            state.geofenceCircle.setRadius(radius);
            document.getElementById('geofence-radius').value = radius;
        }
    };
}

function updateGeofenceStatus(status) {
    const el = document.getElementById('geofence-status');
    const dangerAlertId = 'geofence-danger-alert';
    let dangerAlert = document.getElementById(dangerAlertId);

    if (status === 'breached') {
        el.textContent = 'OUTSIDE';
        el.className = 'font-medium text-red-600 animate-pulse';

        // Show prominent danger alert
        if (!dangerAlert) {
            dangerAlert = document.createElement('div');
            dangerAlert.id = dangerAlertId;
            dangerAlert.className = 'fixed bottom-10 left-1/2 transform -translate-x-1/2 bg-red-600 text-white p-6 rounded-2xl shadow-2xl z-50 flex items-center gap-4 animate-bounce';
            dangerAlert.innerHTML = `
                        <i data-lucide="alert-triangle" class="w-12 h-12"></i>
                        <div>
                            <h2 class="text-2xl font-bold">DANGER ZONE!</h2>
                            <p class="text-lg">The patient has left their safe zone. Please check their location immediately!</p>
                        </div>
                        `;
            document.body.appendChild(dangerAlert);
            if (typeof lucide !== 'undefined') lucide.createIcons();
        }
    } else {
        el.textContent = 'INSIDE';
        el.className = 'font-medium text-green-600';

        // Remove danger alert
        if (dangerAlert) {
            dangerAlert.remove();
        }
    }
}

// --- Form Submit Handlers ---

function handleScheduleSubmit(e) {
    e.preventDefault();
    const item = {
        time: document.getElementById('schedule-time').value,
        activity: document.getElementById('schedule-activity').value,
        icon: document.getElementById('schedule-icon').value,
        location_url: document.getElementById('schedule-location').value,
    };
    socket.emit('add_schedule_item', { patient_id: state.currentPatientId, item: item });
    e.target.reset();
}

function handleMedicationSubmit(e) {
    e.preventDefault();
    const item = {
        name: document.getElementById('med-name').value,
        dose: document.getElementById('med-dose').value,
        time: document.getElementById('med-time').value,
        notes: "", // TODO: Add notes field
    };
    socket.emit('add_medication', { patient_id: state.currentPatientId, item: item });
    e.target.reset();
}

function handleGeofenceSubmit(e) {
    e.preventDefault();

    const lat = document.getElementById('geofence-lat').value;
    const lng = document.getElementById('geofence-lng').value;
    const radius = document.getElementById('geofence-radius').value;

    if (!lat || !lng || !radius) {
        showToast("Please click on the map to select a safe zone first.", 'error');
        return;
    }

    const data = {
        patient_id: state.currentPatientId,
        lat: parseFloat(lat),
        lng: parseFloat(lng),
        radius: parseFloat(radius)
    };

    socket.emit('set_geofence', data);
    showToast("Safe zone updated successfully!", 'success');
}

function showEditPatientModal() {
    const info = state.patientData.info;
    if (!info) return;

    const nameEl = document.getElementById('edit-patient-name');
    const dobEl = document.getElementById('edit-patient-dob');
    const bloodEl = document.getElementById('edit-patient-blood-type');
    const allergiesEl = document.getElementById('edit-patient-allergies');
    const conditionsEl = document.getElementById('edit-patient-conditions');

    if (nameEl) nameEl.value = info.full_name;
    if (dobEl) dobEl.value = info.dob;
    if (bloodEl) bloodEl.value = info.blood_type || '';
    if (allergiesEl) allergiesEl.value = info.allergies || '';
    if (conditionsEl) conditionsEl.value = info.conditions || '';

    showModal('modal-edit-patient');
}

function handleEditPatientSubmit(e) {
    e.preventDefault();

    const nameEl = document.getElementById('edit-patient-name');
    const dobEl = document.getElementById('edit-patient-dob');
    const bloodEl = document.getElementById('edit-patient-blood-type');
    const allergiesEl = document.getElementById('edit-patient-allergies');
    const conditionsEl = document.getElementById('edit-patient-conditions');

    const data = {
        patient_id: state.currentPatientId,
        full_name: nameEl ? nameEl.value : '',
        dob: dobEl ? dobEl.value : '',
        blood_type: bloodEl ? bloodEl.value : '',
        allergies: allergiesEl ? allergiesEl.value : '',
        conditions: conditionsEl ? conditionsEl.value : ''
    };

    socket.emit('update_patient_info', data);
    hideModal('modal-edit-patient');
    showToast('Updating patient info...', 'info');
}

// --- Cognitive Test Logic ---

const questionBank = [
    { q: "What is the current year?", a: ["2024", "2025", "2026", "2027"], c: 2 }, // Adjust based on current date if needed, aiming for 2026 as per logs
    { q: "What day of the week is it today?", a: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], type: "dynamic_day" },
    { q: "What is 2 + 2?", a: ["3", "4", "5", "6"], c: 1 },
    { q: "Which one is a fruit?", a: ["Carrot", "Apple", "Bread", "Chicken"], c: 1 },
    { q: "What do you use to brush your teeth?", a: ["Comb", "Toothbrush", "Spoon", "Pencil"], c: 1 },
    { q: "Which animal barks?", a: ["Cat", "Dog", "Cow", "Bird"], c: 1 },
    { q: "What color is a strawberry?", a: ["Blue", "Red", "Green", "Yellow"], c: 1 },
    { q: "What comes after Tuesday?", a: ["Monday", "Wednesday", "Friday", "Sunday"], c: 1 },
    { q: "Which season is usually cold?", a: ["Summer", "Winter", "Spring", "Autumn"], c: 1 },
    { q: "What do you use to make a phone call?", a: ["Remote", "Phone", "Calculator", "Book"], c: 1 },
    { q: "Where do you sleep?", a: ["Kitchen", "Bathroom", "Bedroom", "Garage"], c: 2 },
    { q: "Who helps you when you are sick?", a: ["Teacher", "Doctor", "Baker", "Pilot"], c: 1 },
    { q: "What is the opposite of Hot?", a: ["Cold", "Warm", "Dry", "Wet"], c: 0 },
    { q: "How many fingers are on one hand?", a: ["4", "5", "6", "10"], c: 1 },
    { q: "What color is the sky on a clear day?", a: ["Green", "Blue", "Red", "Purple"], c: 1 },
    { q: "What do you wear on your feet?", a: ["Hat", "Gloves", "Shoes", "Scarf"], c: 2 },
    { q: "Which one is a vehicle?", a: ["House", "Tree", "Car", "Rock"], c: 2 },
    { q: "What do you drink water from?", a: ["Plate", "Glass", "Fork", "Napkin"], c: 1 },
    { q: "What is 10 - 2?", a: ["5", "8", "10", "12"], c: 1 },
    { q: "Which object is round?", a: ["Box", "Ball", "Table", "Book"], c: 1 }
];

function handleStartTest() {
    console.log("Starting Cognitive Test...");

    // 1. Select 10 random questions
    const shuffled = [...questionBank].sort(() => 0.5 - Math.random());
    const selected = shuffled.slice(0, 10);

    // Handle dynamic questions (like Day of Week)
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const today = days[new Date().getDay()];

    selected.forEach(q => {
        if (q.type === 'dynamic_day') {
            q.c = q.a.indexOf(today);
        }
    });

    state.currentTest = {
        questions: selected,
        index: 0,
        score: 0
    };

    showPage('page-patient-test-questionnaire');
    renderQuestion();
}

function renderQuestion() {
    const test = state.currentTest;
    const q = test.questions[test.index];

    document.getElementById('test-q-number').textContent = test.index + 1;
    document.getElementById('test-question-text').textContent = q.q;

    // Update TTS for question
    const qTTS = document.querySelector('#test-question-text + .tts-btn');
    addTTSListener(qTTS, q.q);

    const container = document.getElementById('test-options-container');
    container.innerHTML = '';

    q.a.forEach((opt, idx) => {
        const btn = document.createElement('button');
        btn.className = "bg-blue-100 hover:bg-blue-200 text-blue-900 text-2xl md:text-3xl font-semibold py-8 px-6 rounded-2xl shadow-sm transition-all transform active:scale-95";
        btn.innerText = opt;
        btn.onclick = () => handleAnswer(idx);
        container.appendChild(btn);
    });
}

function handleAnswer(selectedIndex) {
    const test = state.currentTest;
    const q = test.questions[test.index];

    const isCorrect = selectedIndex === q.c;
    if (isCorrect) {
        test.score += 10;
        showToast("Correct! 🌟", 'success');
    } else {
        showToast("Recorded.", 'info'); // Don't discourage them immediately? Or show "Incorrect"?
    }

    test.index++;

    if (test.index < 10) {
        setTimeout(renderQuestion, 500); // Small delay for feedback
    } else {
        submitTest();
    }
}

function submitTest() {
    const score = state.currentTest.score;
    console.log("Test Complete. Score:", score);

    // Show completion screen (reuse the questionnaire page for simplicity)
    const container = document.querySelector('#page-patient-test-questionnaire .max-w-4xl');
    container.innerHTML = `
                        <div class="bg-white p-12 rounded-3xl shadow-xl text-center">
                            <i data-lucide="trophy" class="w-32 h-32 text-yellow-500 mx-auto mb-6 animate-bounce"></i>
                            <h2 class="text-5xl font-bold mb-6 text-gray-800">Great Job!</h2>
                            <p class="text-3xl text-gray-600 mb-8">You finished the check-in.</p>
                            <p class="text-xl text-gray-400">Redirecting to dashboard...</p>
                        </div>
                        `;
    if (typeof lucide !== 'undefined') lucide.createIcons();

    // Send to server
    socket.emit('submit_test', { public_id: state.patientId, score: score, test_type: 'on_demand' });

    // Go back after 3 seconds
    setTimeout(() => {
        // Reset container content (hacky but works for SPA)
        // ... Ideally we reload or properly reset. 
        // For now, reloading is safest to reset state.
        window.location.reload();
    }, 4000);
}

// --- Initialize Location Map ---
function initLocationMap() {
    // If map already exists, just invalidate size (fixes grey tiles)
    if (state.map) {
        setTimeout(() => state.map.invalidateSize(), 100);
        return;
    }

    // Default view (e.g., center of US or a default location)
    // If we have patient data, use that
    let lat = 40.7128; // Default NYC
    let lng = -74.0060;

    if (state.patientData.location && state.patientData.location.lat) {
        lat = state.patientData.location.lat;
        lng = state.patientData.location.lng;
    }

    state.map = L.map('map-location').setView([lat, lng], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
    }).addTo(state.map);

    // Add initial marker if location exists
    if (state.patientData.location && state.patientData.location.lat) {
        updateLocationMap(state.patientData.location);
    }
}

function updateLocationMap(location) {
    if (!state.map) return;

    const lat = location.lat;
    const lng = location.lng;
    const timestamp = location.timestamp;

    // Create a red icon
    const redIcon = L.icon({
        iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-red.png',
        shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/0.7.7/images/marker-shadow.png',
        iconSize: [25, 41],
        iconAnchor: [12, 41],
        popupAnchor: [1, -34],
        shadowSize: [41, 41]
    });

    // Remove existing marker if any (we store it in state.marker for tracking)
    if (state.locationMarker) {
        state.map.removeLayer(state.locationMarker);
    }

    // Add pulsing red circle for "live" effect
    if (state.locationCircle) {
        state.map.removeLayer(state.locationCircle);
    }

    state.locationMarker = L.marker([lat, lng], { icon: redIcon }).addTo(state.map)
        .bindPopup(`<b>Patient Location</b><br>Last Updated: ${new Date(timestamp).toLocaleTimeString()}`)
        .openPopup();

    state.locationCircle = L.circle([lat, lng], {
        color: 'red',
        fillColor: '#f03',
        fillOpacity: 0.5,
        radius: 50
    }).addTo(state.map);

    state.map.setView([lat, lng], 15);

    // Update text timestamp
    const tsEl = document.getElementById('location-timestamp');
    if (tsEl) tsEl.textContent = new Date(timestamp).toLocaleString();
}

// --- Initialize Geofence Map ---
function initGeofenceMap() {
    if (state.geofenceMap) {
        setTimeout(() => state.geofenceMap.invalidateSize(), 100);
        return;
    }

    const geofence = state.patientData.geofence;
    let lat = 20.903, lng = 74.767, radius = 200; // SVKM Dhule defaults

    if (geofence && geofence.lat) {
        lat = geofence.lat;
        lng = geofence.lng;
        radius = geofence.radius || 200;

        if (geofence.status) {
            updateGeofenceStatus(geofence.status);
        }
    }

    state.geofenceMap = L.map('map-geofence').setView([lat, lng], 16);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
    }).addTo(state.geofenceMap);

    // Initial Circle if data exists
    if (geofence && geofence.lat) {
        state.geofenceCircle = L.circle([lat, lng], {
            color: 'blue',
            fillColor: '#1E90FF',
            fillOpacity: 0.3,
            radius: radius
        }).addTo(state.geofenceMap);

        // Sync inputs
        document.getElementById('geofence-lat').value = lat;
        document.getElementById('geofence-lng').value = lng;
        document.getElementById('geofence-radius').value = radius;
        document.getElementById('geofence-radius-input').value = radius;
    }

    // --- Click to create/move geofence visually ---
    state.geofenceMap.on('click', function (e) {
        const { lat, lng } = e.latlng;
        const currentRadius = parseInt(document.getElementById('geofence-radius-input').value) || 200;

        if (!state.geofenceCircle) {
            state.geofenceCircle = L.circle([lat, lng], {
                color: 'blue',
                fillColor: '#1E90FF',
                fillOpacity: 0.3,
                radius: currentRadius
            }).addTo(state.geofenceMap);
        } else {
            state.geofenceCircle.setLatLng([lat, lng]);
            state.geofenceCircle.setRadius(currentRadius);
        }

        // Update hidden inputs for submission
        document.getElementById('geofence-lat').value = lat;
        document.getElementById('geofence-lng').value = lng;
        document.getElementById('geofence-radius').value = currentRadius;

        showToast(`Position selected. Click 'Set Safe Zone' to save.`, 'info');
    });

    // Handle radius input change
    document.getElementById('geofence-radius-input').oninput = (e) => {
        const r = parseInt(e.target.value);
        if (state.geofenceCircle && !isNaN(r)) {
            state.geofenceCircle.setRadius(r);
            document.getElementById('geofence-radius').value = r;
        }
    };
}

function handleGeofenceSubmit(e) {
    e.preventDefault();

    const lat = document.getElementById('geofence-lat').value;
    const lng = document.getElementById('geofence-lng').value;
    const radius = document.getElementById('geofence-radius').value;

    if (!lat || !lng || !radius) {
        showToast("Please click on the map to select a safe zone first.", 'error');
        return;
    }

    const data = {
        patient_id: state.currentPatientId,
        lat: parseFloat(lat),
        lng: parseFloat(lng),
        radius: parseFloat(radius)
    };

    socket.emit('set_geofence', data);
    showToast("Safe zone updated successfully!", 'success');
}


// --- Onboarding Wizard Logic ---

function showOnboardingModal() {
    state.onboardingStep = 1;
    updateOnboardingUI();
    document.getElementById('onboarding-form').reset();
    document.getElementById('mri-filename-onboarding').textContent = "NIfTI, PNG, or JPG (Max 50MB)";
    document.getElementById('onboarding-loading').classList.add('hidden');
    showModal('modal-onboarding');
}

function nextOnboardingStep() {
    if (state.onboardingStep < 3) {
        state.onboardingStep++;
        updateOnboardingUI();
    }
}

function prevOnboardingStep() {
    if (state.onboardingStep > 1) {
        state.onboardingStep--;
        updateOnboardingUI();
    }
}

function updateOnboardingUI() {
    // Progress Bar
    const progress = (state.onboardingStep / 3) * 100;
    document.getElementById('onboarding-progress').style.width = `${progress}%`;

    // Step Text
    document.getElementById('onboarding-step-text').textContent = `Step ${state.onboardingStep} of 3`;

    // Toggle Steps
    document.querySelectorAll('.onboarding-step').forEach((el, idx) => {
        if (idx + 1 === state.onboardingStep) {
            el.classList.remove('hidden');
        } else {
            el.classList.add('hidden');
        }
    });

    // Toggle Buttons
    const btnPrev = document.getElementById('btn-onboarding-prev');
    const btnNext = document.getElementById('btn-onboarding-next');
    const btnFinish = document.getElementById('btn-onboarding-finish');

    if (state.onboardingStep === 1) {
        btnPrev.classList.add('hidden');
    } else {
        btnPrev.classList.remove('hidden');
    }

    if (state.onboardingStep === 3) {
        btnNext.classList.add('hidden');
        btnFinish.classList.remove('hidden');
    } else {
        btnNext.classList.remove('hidden');
        btnFinish.classList.add('hidden');
    }

    // Refresh Lucide Icons (just in case)
    if (window.lucide) window.lucide.createIcons();
}

async function handleOnboardingSubmit(e) {
    e.preventDefault();

    const form = e.target;
    const formData = new FormData(form);

    const loadingOverlay = document.getElementById('onboarding-loading');
    const loadingText = loadingOverlay.querySelector('p');
    loadingOverlay.classList.remove('hidden');

    // Simulate clinical analysis steps
    const steps = [
        "Uploading biological data...",
        "Processing neuro-imaging...",
        "Aligning cognitive baseline...",
        "Generating patient profile..."
    ];

    let stepIdx = 0;
    const interval = setInterval(() => {
        if (stepIdx < steps.length) {
            if (loadingText) loadingText.textContent = steps[stepIdx];
            stepIdx++;
        }
    }, 1200);

    try {
        const response = await fetch('/add_patient', {
            method: 'POST',
            body: formData,
            headers: {
                'X-Requested-With': 'XMLHttpRequest'
            }
        });

        const result = await response.json();

        // Ensure at least 3 seconds of "analysis" for the UX feel
        setTimeout(() => {
            clearInterval(interval);
            if (result.success) {
                showToast("Patient onboarded successfully!", 'success');
                hideModal('modal-onboarding');
                socket.emit('get_initial_data');
            } else {
                console.error("Onboarding validation error:", result.errors || result.message);
                let errMsg = result.message || "Error onboarding patient.";
                showToast(errMsg, 'error');
                loadingOverlay.classList.add('hidden');
            }
        }, 4000);
    } catch (err) {
        clearInterval(interval);
        console.error("Onboarding error:", err);
        showToast("A network or server error occurred.", 'error');
        loadingOverlay.classList.add('hidden');
    }
}

// --- Start The App ---
document.addEventListener('DOMContentLoaded', initializeApp);