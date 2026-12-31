// ============================================================
// STATE
// ============================================================
let currentScreen = 'screen-home';
let screenHistory = [];
let assessMode = 'full';
let singleDisorderIdx = -1;
let allQuestions = [], allAnswers = [], currentQIdx = 0, questionMeta = [];
let disorderScores = {}, impactScores = {}, dwsScore = null, hwsScore = null;
let skippedModules = new Set(); // disorder IDs the user said they don't engage in
let currentUser = null;
let userProfile = {};
let profileSelections = {
  gender:'', occupation:'', residence:'', living_situation:'',
  device:'', self_rated_health:'', chronic_illness:'',
  physical_activity:'', prev_detox_attempt:'', followup_consent:'',
  study_field:'', profession_role:'', work_mode:''
};
let postAssessDisorderId = null; // set by renderPostAssessmentPrompt, read by savePostAssessmentData
let notifPermission = false;

// ============================================================
// SAFE LOCALSTORAGE PARSE
// Wraps JSON.parse(localStorage.getItem(key)) with try/catch so a corrupt
// or missing entry returns `fallback` instead of throwing. Defined here
// (state.js loads right after data.js) so every later file can use it.
// ============================================================
function safeJsonParse(key, fallback){
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch(e){
    return fallback;
  }
}

// ============================================================
// APP-OPEN STREAK
// Counts consecutive days the user has opened the app, using LOCAL device
// time (not UTC). Idempotent within a single calendar day, so it's safe
// to call multiple times per session — only the first call per day writes.
// Wrapped in an outer try/catch so a corrupted entry, storage failure, or
// any Date API quirk falls through to "Day 1" rather than blocking init.
// ============================================================
function bumpAppOpenStreak(){
  try {
    // Local YYYY-MM-DD via getFullYear/getMonth/getDate — DST-safe because
    // we never compare timestamps across midnight, only calendar strings.
    const ymd = d => {
      const y  = d.getFullYear();
      const m  = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return y + '-' + m + '-' + dd;
    };
    // BUG-033 FIX: compute "yesterday" via calendar-day arithmetic instead of
    // subtracting 86_400_000 ms. On DST forward days the millisecond version
    // can land on the day before yesterday at hour 23, occasionally formatting
    // to the wrong YMD and breaking streak continuity.
    const _today       = new Date();
    const todayYMD     = ymd(_today);
    const yesterdayYMD = ymd(new Date(_today.getFullYear(), _today.getMonth(), _today.getDate() - 1));

    // safeJsonParse may return null or a non-object if the entry was tampered
    // with — normalise to the default shape before reading fields.
    const raw = safeJsonParse('appOpenStreak', null);
    const stored = (raw && typeof raw === 'object') ? raw : { count: 0, lastOpenDate: null };

    if(stored.lastOpenDate === todayYMD){
      // Already counted today — no write, return existing count
      return stored.count || 0;
    }

    const isConsecutive = stored.lastOpenDate === yesterdayYMD;
    const next = {
      count:        isConsecutive ? ((stored.count || 0) + 1) : 1,
      lastOpenDate: todayYMD
    };

    try { localStorage.setItem('appOpenStreak', JSON.stringify(next)); }
    catch(e){ /* quota / disabled — keep in-memory streak for this session */ }
    return next.count;
  } catch(e){
    // Catastrophic failure (Date API broken, etc.) — show Day 1, never block load
    return 1;
  }
}

// ============================================================
// FIX 3: GRADE PERSISTENCE — single authoritative store
// ============================================================
const GRADES_KEY = 'pause_grades';
window.AppGrades = {
  save: function(gradesObj){
    try { localStorage.setItem(GRADES_KEY, JSON.stringify(gradesObj)); } catch(e){}
  },
  load: function(){
    try {
      const raw = localStorage.getItem(GRADES_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch(e){ return {}; }
  },
  update: function(disorderKey, severity){
    const g = this.load();
    g[disorderKey] = severity;
    this.save(g);
  },
  clear: function(){
    localStorage.removeItem(GRADES_KEY);
  }
};


// ============================================================
// TOAST — defined here (state.js loads first) so all files can call it
// ============================================================
function showToast(msg, duration=3000){
  const toast = document.createElement('div');
  toast.textContent = msg;
  toast.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:#0f2d5e;color:#fff;padding:10px 18px;border-radius:20px;font-size:13px;font-weight:600;z-index:9999;white-space:nowrap;box-shadow:0 4px 20px rgba(0,0,0,0.3);max-width:90vw;text-align:center';
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), duration);
}

// ============================================================
// AUTH — Google Sign-In, exchanged through the PAUSE proxy
//
// The browser gets a Google ID token from Google Identity Services and hands it
// to the proxy, which verifies it, exchanges it with Postbase for a session,
// and asserts the resolved user is the migrated one before returning. The
// service key stays server-side; the browser only ever holds its own token.
//
// Password sign-in is disabled for this project (every migrated account is
// Google-only, with no password hash) and the proxy returns 501 for it. The
// form below stays in the tree behind this flag in case it is ever enabled.
// ============================================================
const GOOGLE_CLIENT_ID = '857927388938-3rn4ejm805kukp10cerh4f7oakseejgn.apps.googleusercontent.com';
const PASSWORD_AUTH_ENABLED = false;
let googleSignInInitialized = false;

function initAuth(){
  if(window.google){
    initGoogleSignIn();
  } else {
    window.addEventListener('load', () => {
      if(window.google) initGoogleSignIn();
    });
    setTimeout(() => { if(window.google && !googleSignInInitialized) initGoogleSignIn(); }, 2000);
  }
  PauseAPI.auth.restore().then(({ user }) => {
    if(user) handleUser(user);
    else handleLogout();
  });
}

function initGoogleSignIn(){
  if(googleSignInInitialized) return;
  googleSignInInitialized = true;

  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: handleGoogleCredential,
    auto_select: false,
    cancel_on_tap_outside: true
  });
  _renderGoogleButton();
}

function _renderGoogleButton(){
  const btnEl = document.getElementById('googleSignInBtn');
  if(!btnEl) return;
  // BUG-006 FIX: clear-and-rerender is a documented GIS workaround for stale
  // iframe state when a tab is backgrounded then re-foregrounded. GIS may throw
  // or log a multi-init warning on rerender; swallow it so nothing surfaces.
  btnEl.innerHTML = '';
  try {
    google.accounts.id.renderButton(btnEl, {
      theme:'outline', size:'large', width:320,
      text:'continue_with', shape:'rectangular'
    });
  } catch(e){ /* GIS rerender warning — expected, intentionally swallowed */ }
}

async function handleGoogleCredential(response){
  // T&C is enforced at termsModal before loginModal is ever shown.
  // Safety net: if consent missing, redirect back to terms.
  if(!localStorage.getItem('pause_terms_accepted')){
    closeModal('loginModal');
    setTimeout(() => openModal('termsModal'), 250);
    return;
  }
  _authError('');
  const { user, error } = await PauseAPI.auth.signInWithGoogle(response.credential);

  if(error || !user){
    // A 409 means the proxy refused because this Google account is not linked
    // to its migrated user — surfacing that verbatim matters, because the
    // alternative is signing someone into an app that looks wiped.
    console.error('Auth error:', error);
    _authError(error?.message || 'Login failed — please try again.');
    return;
  }
  closeModal('loginModal');
  handleUser(user);
}

function _authBusy(busy, label){
  const btn = document.getElementById('authSubmitBtn');
  if(btn){ btn.disabled = busy; btn.textContent = busy ? 'Please wait…' : label; }
}

function _authError(msg){
  const el = document.getElementById('authError');
  if(el){ el.textContent = msg || ''; el.style.display = msg ? 'block' : 'none'; }
}

// The login sheet doubles as sign-up; this flips the copy and the submit path.
let _authMode = 'signin';

function setAuthMode(mode){
  _authMode = mode === 'signup' ? 'signup' : 'signin';
  const isSignup = _authMode === 'signup';
  const t = document.getElementById('authTitle');
  const s = document.getElementById('authSubtitle');
  const b = document.getElementById('authSubmitBtn');
  const g = document.getElementById('authToggleText');
  if(t) t.textContent = isSignup ? 'Create your account' : "Welcome back";
  if(s) s.textContent = isSignup
    ? 'Choose a password of at least 8 characters. Your email is only used to sign you in.'
    : 'Sign in to save your progress and sync your data across devices.';
  if(b) b.textContent = isSignup ? 'Create account' : 'Sign in';
  if(g) g.innerHTML = isSignup
    ? `Already have an account? <a href="#" onclick="setAuthMode('signin');return false" style="color:var(--accent);font-weight:700">Sign in</a>`
    : `New to PAUSE? <a href="#" onclick="setAuthMode('signup');return false" style="color:var(--accent);font-weight:700">Create an account</a>`;
  _authError('');
}

async function submitAuth(){
  // T&C is enforced at termsModal before loginModal is ever shown.
  // Safety net: if consent missing, redirect back to terms.
  if(!localStorage.getItem('pause_terms_accepted')){
    closeModal('loginModal');
    setTimeout(() => openModal('termsModal'), 250);
    return;
  }
  const email = (document.getElementById('authEmail')?.value || '').trim();
  const password = document.getElementById('authPassword')?.value || '';
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ _authError('Please enter a valid email address.'); return; }
  if(password.length < 8){ _authError('Password must be at least 8 characters.'); return; }

  _authError('');
  const label = _authMode === 'signup' ? 'Create account' : 'Sign in';
  _authBusy(true, label);

  const { user, error } = _authMode === 'signup'
    ? await PauseAPI.auth.signUp(email, password)
    : await PauseAPI.auth.signIn(email, password);

  _authBusy(false, label);

  if(error || !user){
    _authError(error?.message || 'Sign-in failed — please try again.');
    return;
  }
  const pwEl = document.getElementById('authPassword');
  if(pwEl) pwEl.value = '';
  closeModal('loginModal');
  handleUser(user);
}

async function handleUser(user){
  localStorage.removeItem('guestAssessWarningShown'); // BUG8 FIX: reset so warning shows for new users on shared devices
  currentUser = user;
  const avatar = document.getElementById('userAvatar');
  if(avatar){
    avatar.style.display = 'flex';
    avatar.textContent = (user.email || '?').charAt(0).toUpperCase();
  }
  renderLoginBanner();
  renderAccountSection();

  // FIX 1: Profile is mandatory — no skip path
  const profile = localStorage.getItem('pause_profile_' + user.id)
               || localStorage.getItem('pauseProfile_' + user.id) // migrate old key
               || localStorage.getItem('pause_profile_guest'); // migrate from guest session
  if(profile){
    try { userProfile = JSON.parse(profile); } catch(e){ userProfile = {}; }
    // Migrate old key to new if needed
    localStorage.setItem('pause_profile_' + user.id, JSON.stringify(userProfile));
  }
  // FIX B: pull every per-user data type from the cloud, then re-render.
  // After this resolves, if there's still no profile (neither local nor remote),
  // open the profile modal so the user fills it in.
  loadAllUserDataFromCloud(user.id).finally(() => {
    if(!userProfile || !userProfile.age){
      setTimeout(() => openModal('profileModal'), 800);
    }
  });
}

function handleLogout(){
  currentUser = null;
  userProfile = {}; // BUG19 FIX: clear profile so next user doesn't see stale data
  // BUG7 FIX: reset profileSelections so previous user's radio buttons don't bleed through
  profileSelections = {
    gender:'', occupation:'', residence:'', living_situation:'',
    device:'', self_rated_health:'', chronic_illness:'',
    physical_activity:'', prev_detox_attempt:'', followup_consent:'',
    study_field:'', profession_role:'', work_mode:''
  };
  const _avatar = document.getElementById('userAvatar');
  if(_avatar) _avatar.style.display = 'none';
  renderLoginBanner();
  renderAccountSection();
}

async function logoutUser(){
  await PauseAPI.auth.signOut();
  handleLogout();
  // Do NOT clear AppGrades on logout — user may re-login immediately
  // and CBT modules should remain personalised to their last assessment
  closeModal('userModal');
}

function renderLoginBanner(){
  const el = document.getElementById('loginBannerHome');
  if(currentUser){ el.innerHTML = ''; return; }
  el.innerHTML = `
    <div class="login-banner" onclick="openLoginFlow()">
      <div>🔒</div>
      <div class="login-banner-text">
        <div class="login-banner-title">Login to save your progress</div>
        <div class="login-banner-sub">Data may be lost if you clear the app</div>
      </div>
      <div class="login-banner-arrow">›</div>
    </div>`;
}

function renderAccountSection(){
  const el = document.getElementById('accountSection');
  if(currentUser){
    const withdrawn = !!localStorage.getItem('pause_research_withdrawn');
    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">
        <div style="width:44px;height:44px;border-radius:50%;background:var(--accent);display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:#fff">${currentUser.email.charAt(0).toUpperCase()}</div>
        <div>
          <div style="font-size:14px;font-weight:700;color:var(--text)">${currentUser.email}</div>
          <div style="font-size:11px;color:var(--muted)">Signed in · Your data is safe</div>
        </div>
      </div>
      <button class="btn-secondary" style="margin-top:0;margin-bottom:8px" onclick="openEditProfile()">✏️ Edit My Details</button>
      <button class="btn-secondary" style="margin-top:0;margin-bottom:8px" onclick="logoutUser()">Sign Out</button>

      <!-- IEC §13: Data-Principal Rights (DPDP Act §6 erasure right + grievance contact) -->
      <div style="margin-top:18px;padding:14px;background:rgba(192,57,43,0.06);border-left:3px solid #c0392b;border-radius:0 10px 10px 0">
        <div style="font-size:12px;font-weight:700;color:#c0392b;margin-bottom:6px">🔒 Your Data Rights</div>
        <p style="font-size:11.5px;color:var(--muted);line-height:1.6;margin:0 0 10px">Under the DPDP Act, 2023 you may withdraw research consent and request permanent deletion of your research data at any time. To request deletion, use the feedback form below and choose the "🗑️ Delete my data" category — your request is processed within a reasonable time. Already-published aggregate results cannot identify you and cannot be retracted.</p>
        ${withdrawn
          ? '<p style="font-size:11px;color:#c0392b;font-weight:700;margin:0 0 8px">Status: Research participation withdrawn.</p>'
          : ''}
        <p style="font-size:10.5px;color:var(--muted);margin:0;line-height:1.55">For privacy queries or grievance, please use the feedback form below.</p>
      </div>`;
  } else {
    el.innerHTML = `
      <p style="font-size:13px;color:var(--muted);margin-bottom:14px">Sign in to keep your progress safe and sync across your devices.</p>
      <button class="btn-primary" onclick="openLoginFlow()">🔐 Sign In / Create Account</button>`;
  }
}

// ============================================================
// PROFILE
// ============================================================
function selectOption(type, value, btn){
  const containerMap = {
    gender:             'genderOptions',
    occupation:         'occupationOptions',
    residence:          'residenceOptions',
    living_situation:   'livingSituationOptions',
    device:             'deviceOptions',
    self_rated_health:  'selfRatedHealthOptions',
    chronic_illness:    'chronicIllnessOptions',
    physical_activity:  'physicalActivityOptions',
    prev_detox_attempt: 'prevDetoxOptions',
    followup_consent:   'followupConsentOptions'
  };
  const containerId = containerMap[type];
  if(containerId) document.querySelectorAll(`#${containerId} .form-option`).forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
  profileSelections[type] = value;
}

// ============================================================
// OCCUPATION BRANCHES
// ============================================================
const _allBranches = ['student','healthcare','it','govt','other'];

function showOccupationBranch(type){
  _allBranches.forEach(b => {
    const el = document.getElementById('branch-' + b);
    if(el) el.style.display = 'none';
  });
  profileSelections.study_field    = '';
  profileSelections.profession_role = '';
  profileSelections.work_mode      = '';
  ['studyFieldOptions','healthcareRoleOptions','itRoleOptions','workModeOptions','govtRoleOptions','otherProfessionOptions']
    .forEach(id => {
      const el = document.getElementById(id);
      if(el) el.querySelectorAll('.form-option').forEach(b => b.classList.remove('selected'));
    });
  // BUG-016 FIX: clear ALL occupation-conditional text inputs (not just two)
  // so switching occupations doesn't leak stale values from a previous branch.
  ['profileCollegeName','profileWorkplace','profileHcDepartment',
   'profileItCompany','profileItDepartment',
   'profileGovtOrg','profileDepartment','profileOtherOrg'].forEach(id => {
    const el = document.getElementById(id);
    if(el) el.value = '';
  });
  if(type !== 'none'){
    const el = document.getElementById('branch-' + type);
    if(el) el.style.display = 'block';
  }
}

function selectProfessionDetail(key, value, btn){
  profileSelections[key] = value;
  if(btn && btn.parentElement){
    btn.parentElement.querySelectorAll('.form-option').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
  }
}

// FIX A: highlight + scroll the first missing field, then toast its name.
// `target` is an element ID (input/select) OR a form-options container ID.
function _highlightProfileField(targetId, friendlyName){
  const el = document.getElementById(targetId);
  if(el){
    try { el.scrollIntoView({behavior:'smooth', block:'center'}); } catch(e){}
    const prevOutline   = el.style.outline;
    const prevBoxShadow = el.style.boxShadow;
    el.style.outline   = '2px solid #c0392b';
    el.style.boxShadow = '0 0 0 4px rgba(192,57,43,0.18)';
    el.style.borderRadius = el.style.borderRadius || '12px';
    setTimeout(() => { el.style.outline = prevOutline; el.style.boxShadow = prevBoxShadow; }, 2800);
  }
  showToast('Please fill: ' + friendlyName);
}

function saveProfile(){
  // ── FIX A: every required field validated; first miss scrolls + highlights + toasts ──
  const ageRaw = document.getElementById('profileAge').value;
  const age    = parseInt(ageRaw, 10);
  if(!ageRaw || isNaN(age) || age < 18 || age > 100){
    _highlightProfileField('profileAge', 'Age (must be 18 or older)');
    return;
  }
  if(!profileSelections.gender){            _highlightProfileField('genderOptions', 'Gender'); return; }
  if(!document.getElementById('profileEducation').value){
    _highlightProfileField('profileEducation', 'Education'); return;
  }
  if(!profileSelections.occupation){        _highlightProfileField('occupationOptions', 'Occupation'); return; }

  // Occupation-conditional fields (NEW required text inputs)
  if(profileSelections.occupation === 'Student'){
    if(!profileSelections.study_field){     _highlightProfileField('studyFieldOptions', 'Field of Study'); return; }
    const college = document.getElementById('profileCollegeName')?.value?.trim();
    if(!college){                           _highlightProfileField('profileCollegeName', 'College / Institution name'); return; }
  }
  if(profileSelections.occupation === 'Healthcare'){
    if(!profileSelections.profession_role){ _highlightProfileField('healthcareRoleOptions', 'Healthcare role'); return; }
    const wp = document.getElementById('profileWorkplace')?.value?.trim();
    if(!wp){                                _highlightProfileField('profileWorkplace', 'Hospital / Organisation'); return; }
    const hcDept = document.getElementById('profileHcDepartment')?.value?.trim();
    if(!hcDept){                            _highlightProfileField('profileHcDepartment', 'Department / Specialty'); return; }
  }
  if(profileSelections.occupation === 'IT Professional'){
    if(!profileSelections.profession_role){ _highlightProfileField('itRoleOptions', 'IT role'); return; }
    if(!profileSelections.work_mode){       _highlightProfileField('workModeOptions', 'Work mode'); return; }
    const co = document.getElementById('profileItCompany')?.value?.trim();
    if(!co){                                _highlightProfileField('profileItCompany', 'Company / Organisation'); return; }
    const itDept = document.getElementById('profileItDepartment')?.value?.trim();
    if(!itDept){                            _highlightProfileField('profileItDepartment', 'Department / Team'); return; }
  }
  if(profileSelections.occupation === 'Government / Public Sector'){
    if(!profileSelections.profession_role){ _highlightProfileField('govtRoleOptions', 'Government role'); return; }
    const govtOrg = document.getElementById('profileGovtOrg')?.value?.trim();
    if(!govtOrg){                           _highlightProfileField('profileGovtOrg', 'Organisation / Office'); return; }
    const govtDept = document.getElementById('profileDepartment')?.value?.trim();
    if(!govtDept){                          _highlightProfileField('profileDepartment', 'Department'); return; }
  }
  if(profileSelections.occupation === 'Other Professional'){
    if(!profileSelections.profession_role){ _highlightProfileField('otherProfessionOptions', 'Professional field'); return; }
    const otherOrg = document.getElementById('profileOtherOrg')?.value?.trim();
    if(!otherOrg){                          _highlightProfileField('profileOtherOrg', 'Organisation / Workplace'); return; }
  }

  if(!document.getElementById('profileCountry').value){ _highlightProfileField('profileCountry', 'Country'); return; }
  if(!profileSelections.residence){         _highlightProfileField('residenceOptions', 'Area of residence'); return; }
  if(!profileSelections.living_situation){  _highlightProfileField('livingSituationOptions', 'Living situation'); return; }
  if(!profileSelections.device){            _highlightProfileField('deviceOptions', 'Primary device'); return; }
  if(!document.getElementById('profileScreentime').value){ _highlightProfileField('profileScreentime', 'Daily screen time'); return; }
  if(!document.getElementById('profileSleep').value){      _highlightProfileField('profileSleep',      'Average sleep');     return; }
  if(!profileSelections.self_rated_health){ _highlightProfileField('selfRatedHealthOptions', 'Overall health rating'); return; }
  if(!profileSelections.chronic_illness){   _highlightProfileField('chronicIllnessOptions',  'Chronic illness question'); return; }
  if(!profileSelections.physical_activity){ _highlightProfileField('physicalActivityOptions','Physical activity level');  return; }
  if(!profileSelections.prev_detox_attempt){_highlightProfileField('prevDetoxOptions',       'Digital detox question');   return; }
  // Follow-up consent and referral questions removed — not collected.

  userProfile = {
    age,
    gender:             profileSelections.gender,
    education:          document.getElementById('profileEducation').value,
    occupation:         profileSelections.occupation,
    study_field:        profileSelections.study_field    || null,
    college_name:       document.getElementById('profileCollegeName')?.value?.trim() || null,
    profession_role:    profileSelections.profession_role || null,
    work_mode:          profileSelections.work_mode       || null,
    workplace:          document.getElementById('profileWorkplace')?.value?.trim()    || null,
    hc_department:      document.getElementById('profileHcDepartment')?.value?.trim() || null,
    it_company:         document.getElementById('profileItCompany')?.value?.trim()    || null,
    it_department:      document.getElementById('profileItDepartment')?.value?.trim() || null,
    govt_org:           document.getElementById('profileGovtOrg')?.value?.trim()      || null,
    govt_department:    document.getElementById('profileDepartment')?.value?.trim()   || null,
    other_org:          document.getElementById('profileOtherOrg')?.value?.trim()     || null,
    country:            document.getElementById('profileCountry').value || null,
    residence_type:     profileSelections.residence,
    living_situation:   profileSelections.living_situation,
    primary_device:     profileSelections.device,
    daily_screentime:   document.getElementById('profileScreentime').value,
    avg_sleep:          document.getElementById('profileSleep').value,
    self_rated_health:  profileSelections.self_rated_health,
    chronic_illness:    profileSelections.chronic_illness,
    physical_activity:  profileSelections.physical_activity,
    prev_detox_attempt: profileSelections.prev_detox_attempt,
    referral_source:    null,
    followup_consent:   null,
    terms_version:      '1.0',
    createdAt:          new Date().toISOString()
  };

  if(currentUser){
    // L3 FIX: write only the canonical key — handleUser() already migrates old pauseProfile_ key on login
    localStorage.setItem('pause_profile_' + currentUser.id, JSON.stringify(userProfile));
    syncProfileToCloud(); // FIX B: was previously only called from saveEditProfile
  } else {
    localStorage.setItem('pause_profile_guest', JSON.stringify(userProfile)); // BUG5 FIX: persist for guests
  }
  closeModal('profileModal');
}

// Edit-modal occupation-branch parity — mirrors showOccupationBranch in the
// signup modal but operates on the edit-* IDs. Hides every branch and shows
// only the one matching the currently selected occupation.
const _editAllBranches = ['student','healthcare','it','govt','other'];
function showEditOccupationBranch(occupationValue){
  // Map the occupation <option value> to its branch suffix
  const map = {
    'Student':                    'student',
    'Healthcare':                 'healthcare',
    'IT Professional':            'it',
    'Government / Public Sector': 'govt',
    'Other Professional':         'other'
  };
  const target = map[occupationValue] || null; // 'Not Working' or unknown → no branch
  _editAllBranches.forEach(b => {
    const el = document.getElementById('edit-branch-' + b);
    if(el) el.style.display = (b === target) ? 'block' : 'none';
  });
}

// FIX 6: Edit profile — opened from userModal "Edit My Details" button
function openEditProfile(){
  closeModal('userModal');
  if(!userProfile || !userProfile.age){ openModal('profileModal'); return; }
  const sv = function(id, val){
    const el = document.getElementById(id);
    if(!el || val === undefined || val === null) return;
    el.value = val;
  };
  sv('editAge',           userProfile.age);
  sv('editGender',        userProfile.gender);
  sv('editOccupation',    userProfile.occupation);
  sv('editCountry',       userProfile.country);
  sv('editDevice',        userProfile.primary_device);
  sv('editScreentime',    userProfile.daily_screentime);
  sv('editSleep',         userProfile.avg_sleep);
  sv('editActivity',      userProfile.physical_activity);
  sv('editHealth',        userProfile.self_rated_health);
  sv('editChronic',       userProfile.chronic_illness);
  // Pre-fill branch fields so users don't have to retype what we already have
  sv('editStudyField',    userProfile.study_field);
  sv('editCollegeName',   userProfile.college_name);
  sv('editHcRole',        userProfile.occupation === 'Healthcare'                 ? userProfile.profession_role : '');
  sv('editItRole',        userProfile.occupation === 'IT Professional'            ? userProfile.profession_role : '');
  sv('editGovtRole',      userProfile.occupation === 'Government / Public Sector' ? userProfile.profession_role : '');
  sv('editOtherRole',     userProfile.occupation === 'Other Professional'         ? userProfile.profession_role : '');
  sv('editWorkMode',      userProfile.work_mode);
  sv('editWorkplace',     userProfile.workplace);
  sv('editHcDepartment',  userProfile.hc_department);
  sv('editItCompany',     userProfile.it_company);
  sv('editItDepartment',  userProfile.it_department);
  sv('editGovtOrg',       userProfile.govt_org);
  sv('editGovtDepartment',userProfile.govt_department);
  sv('editOtherOrg',      userProfile.other_org);
  showEditOccupationBranch(userProfile.occupation);

  // Study-code row: show ONLY to users who consented to research. Pre-fill with
  // their current code (if any) so they can see/correct it. A student who forgot
  // to enter it at sign-in can add it here — no logout needed.
  const scRow = document.getElementById('editStudyCodeRow');
  const scInput = document.getElementById('editStudyCode');
  const scMsg = document.getElementById('editStudyCodeMsg');
  let _consented = false;
  try { const rc = JSON.parse(localStorage.getItem('pause_research_consent') || 'null'); _consented = !!(rc && rc.consented === true); } catch(e){}
  if(scRow){ scRow.style.display = _consented ? 'block' : 'none'; }
  if(scInput){
    const existing = _getStoredStudyCode() || '';
    scInput.value = existing;
    scInput.style.borderColor = '';
    _editStudyCode = existing || null;
    _editStudyCodeValid = true;
    _editStudyCodeChecking = false;
  }
  if(scMsg){ scMsg.textContent = ''; }

  openModal('editProfileModal');
}

async function saveEditProfile(){
  const _highlightEdit = (id, name) => _highlightProfileField(id, name);
  const _val = id => (document.getElementById(id)?.value || '').trim();

  // --- Common validation ---
  const ageRaw = document.getElementById('editAge').value;
  const age    = parseInt(ageRaw, 10);
  if(!ageRaw || isNaN(age) || age < 18 || age > 100){ _highlightEdit('editAge', 'Age (must be 18 or older)'); return; }
  if(!_val('editGender')){     _highlightEdit('editGender',     'Gender');                return; }
  const occupation = _val('editOccupation');
  if(!occupation){             _highlightEdit('editOccupation', 'Occupation');            return; }
  if(!_val('editDevice')){     _highlightEdit('editDevice',     'Primary device');        return; }
  if(!_val('editScreentime')){ _highlightEdit('editScreentime', 'Daily screen time');     return; }
  if(!_val('editSleep')){      _highlightEdit('editSleep',      'Average sleep');         return; }
  if(!_val('editActivity')){   _highlightEdit('editActivity',   'Physical activity level'); return; }
  if(!_val('editHealth')){     _highlightEdit('editHealth',     'Overall health rating'); return; }
  if(!_val('editChronic')){    _highlightEdit('editChronic',    'Chronic illness question'); return; }

  // Study code (only present for research participants). If a non-blank code is
  // typed it must match an active code; blank is fine. Run a final check if one
  // is still pending.
  const scInput = document.getElementById('editStudyCode');
  const scRowVisible = document.getElementById('editStudyCodeRow')?.style.display !== 'none';
  if(scInput && scRowVisible){
    const raw = (scInput.value || '').trim().toUpperCase();
    if(raw !== '' && (_editStudyCodeChecking || _editStudyCode !== raw)){
      const result = await _lookupStudyCode(raw);
      if(result === undefined){ _editStudyCode = null; _editStudyCodeValid = true; }
      else if(result === null){ _editStudyCode = null; _editStudyCodeValid = false; }
      else { _editStudyCode = raw; _editStudyCodeValid = true; }
    }
    if(!_editStudyCodeValid){
      const scMsg = document.getElementById('editStudyCodeMsg');
      if(scMsg){ scMsg.textContent = '⚠️ Please fix or clear the study code before saving.'; scMsg.style.color = '#e74c3c'; }
      if(scInput){ scInput.style.outline = '3px solid #c0392b'; scInput.focus(); setTimeout(() => { if(scInput) scInput.style.outline = ''; }, 1800); }
      return;
    }
  }

  // --- Occupation-conditional validation (only validates the visible branch) ---
  if(occupation === 'Student'){
    if(!_val('editStudyField'))   { _highlightEdit('editStudyField',   'Field of Study');                return; }
    if(!_val('editCollegeName'))  { _highlightEdit('editCollegeName',  'College / Institution name');    return; }
  } else if(occupation === 'Healthcare'){
    if(!_val('editHcRole'))       { _highlightEdit('editHcRole',       'Healthcare role');               return; }
    if(!_val('editWorkplace'))    { _highlightEdit('editWorkplace',    'Hospital / Organisation');       return; }
    if(!_val('editHcDepartment')) { _highlightEdit('editHcDepartment', 'Department / Specialty');        return; }
  } else if(occupation === 'IT Professional'){
    if(!_val('editItRole'))       { _highlightEdit('editItRole',       'IT role');                       return; }
    if(!_val('editWorkMode'))     { _highlightEdit('editWorkMode',     'Work mode');                     return; }
    if(!_val('editItCompany'))    { _highlightEdit('editItCompany',    'Company / Organisation');        return; }
    if(!_val('editItDepartment')) { _highlightEdit('editItDepartment', 'Department / Team');             return; }
  } else if(occupation === 'Government / Public Sector'){
    if(!_val('editGovtRole'))      { _highlightEdit('editGovtRole',       'Government role');             return; }
    if(!_val('editGovtOrg'))       { _highlightEdit('editGovtOrg',        'Organisation / Office');       return; }
    if(!_val('editGovtDepartment')){ _highlightEdit('editGovtDepartment', 'Department');                  return; }
  } else if(occupation === 'Other Professional'){
    if(!_val('editOtherRole'))    { _highlightEdit('editOtherRole', 'Professional field');            return; }
    if(!_val('editOtherOrg'))     { _highlightEdit('editOtherOrg',  'Organisation / Workplace');      return; }
  }
  // 'Not Working' or any unmapped occupation: no extra fields to validate.

  // --- Apply common updates ---
  userProfile.age                = age;
  userProfile.gender             = _val('editGender');
  userProfile.occupation         = occupation;
  userProfile.country            = _val('editCountry') || userProfile.country;
  userProfile.primary_device     = _val('editDevice');
  userProfile.daily_screentime   = _val('editScreentime');
  userProfile.avg_sleep          = _val('editSleep');
  userProfile.physical_activity  = _val('editActivity');
  userProfile.self_rated_health  = _val('editHealth');
  userProfile.chronic_illness    = _val('editChronic');

  // --- Apply occupation-conditional updates and CLEAR the others so stale
  // values from a prior occupation don't leak into the saved profile ---
  userProfile.study_field     = (occupation === 'Student')                    ? (_val('editStudyField')    || null) : null;
  userProfile.college_name    = (occupation === 'Student')                    ? (_val('editCollegeName')   || null) : null;
  userProfile.workplace       = (occupation === 'Healthcare')                 ? (_val('editWorkplace')     || null) : null;
  userProfile.hc_department   = (occupation === 'Healthcare')                 ? (_val('editHcDepartment')  || null) : null;
  userProfile.work_mode       = (occupation === 'IT Professional')            ? (_val('editWorkMode')      || null) : null;
  userProfile.it_company      = (occupation === 'IT Professional')            ? (_val('editItCompany')     || null) : null;
  userProfile.it_department   = (occupation === 'IT Professional')            ? (_val('editItDepartment')  || null) : null;
  userProfile.govt_org        = (occupation === 'Government / Public Sector') ? (_val('editGovtOrg')       || null) : null;
  userProfile.govt_department = (occupation === 'Government / Public Sector') ? (_val('editGovtDepartment')|| null) : null;
  userProfile.other_org       = (occupation === 'Other Professional')         ? (_val('editOtherOrg')      || null) : null;
  userProfile.profession_role = (
    occupation === 'Healthcare'                 ? _val('editHcRole')    :
    occupation === 'IT Professional'            ? _val('editItRole')    :
    occupation === 'Government / Public Sector' ? _val('editGovtRole')  :
    occupation === 'Other Professional'         ? _val('editOtherRole') : null
  ) || null;

  userProfile.updatedAt = new Date().toISOString();

  // Persist study code (if the row was shown) so it tags Profiles + future
  // Assessments via _getStoredStudyCode().
  if(document.getElementById('editStudyCodeRow')?.style.display !== 'none'){
    _setStoredStudyCode(_editStudyCode || null);
  }

  // --- Persist locally ---
  if(currentUser){
    localStorage.setItem('pause_profile_' + currentUser.id, JSON.stringify(userProfile));
  } else {
    localStorage.setItem('pause_profile_guest', JSON.stringify(userProfile));
  }

  // --- Sync to the cloud (logged-in users only) ---
  syncProfileToCloud();

  closeModal('editProfileModal');
  showToast('✅ Profile updated!');
  setTimeout(() => showUserModal(), 300);
}

// ============================================================
// PROFILE SYNC TO THE CLOUD
// Syncs edited profile fields independently of assessment saves.
// Requires a 'Profiles' table on the backend — see migration note below.
//
// SQL to run once against the Postbase database:
//   CREATE TABLE IF NOT EXISTS "Profiles" (
//     user_id uuid PRIMARY KEY REFERENCES auth.users(id),
//     age int, gender text, occupation text, country text,
//     primary_device text, daily_screentime text,
//     avg_sleep text, self_rated_health text,
//     chronic_illness text, physical_activity text,
//     updated_at timestamptz DEFAULT now()
//   );
//   ALTER TABLE "Profiles" ENABLE ROW LEVEL SECURITY;
//   CREATE POLICY "Users manage own profile" ON "Profiles"
//     USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
// ============================================================
async function syncProfileToCloud(){
  if(!currentUser) return;
  if(localStorage.getItem('pause_research_withdrawn')) return;
  // BUG-010 FIX: don't create an empty Profiles row if the user hasn't filled
  // the profile form yet. Age is the cheapest required field — its absence
  // means userProfile is uninitialised. Sync runs again after saveProfile/saveEditProfile.
  if(!userProfile || !userProfile.age) return;
  try {
    // user_id is deliberately absent — the proxy derives it from the caller's
    // token. Sending one would be ignored and stripped server-side.
    const { error } = await PauseAPI.profile.save({
      age:                userProfile.age                || null,
      gender:             userProfile.gender             || null,
      education:          userProfile.education          || null,
      occupation:         userProfile.occupation         || null,
      study_field:        userProfile.study_field        || null,
      college_name:       userProfile.college_name       || null,
      profession_role:    userProfile.profession_role    || null,
      work_mode:          userProfile.work_mode          || null,
      workplace:          userProfile.workplace          || null,
      hc_department:      userProfile.hc_department      || null,
      it_company:         userProfile.it_company         || null,
      it_department:      userProfile.it_department      || null,
      govt_org:           userProfile.govt_org           || null,
      govt_department:    userProfile.govt_department    || null,
      other_org:          userProfile.other_org          || null,
      country:            userProfile.country            || null,
      residence_type:     userProfile.residence_type     || null,
      living_situation:   userProfile.living_situation   || null,
      primary_device:     userProfile.primary_device     || null,
      daily_screentime:   userProfile.daily_screentime   || null,
      avg_sleep:          userProfile.avg_sleep          || null,
      self_rated_health:  userProfile.self_rated_health  || null,
      chronic_illness:    userProfile.chronic_illness    || null,
      physical_activity:  userProfile.physical_activity  || null,
      prev_detox_attempt: userProfile.prev_detox_attempt || null,
      referral_source:    userProfile.referral_source    || null,
      followup_consent:   typeof userProfile.followup_consent === 'boolean' ? userProfile.followup_consent : null,
      study_code:         _getStoredStudyCode(),
      terms_version:      userProfile.terms_version      || '1.0'
    });
    if(error){ console.warn('Profile sync error:', error); _showSyncErrorToast(); }
  } catch(e){ console.warn('Profile sync error:', e); _showSyncErrorToast(); }
}

// ============================================================
// FIX B: SYNC HELPERS
// Toast user once per session if any cloud sync fails. Prevents toast-spam
// when offline / RLS misconfigured / network flaky, while still surfacing
// the issue prominently the first time it happens.
// ============================================================
let _syncErrorToastShown = false;
function _showSyncErrorToast(){
  if(_syncErrorToastShown) return;
  _syncErrorToastShown = true;
  showToast("Couldn't sync to cloud — your data is saved locally only.", 4500);
}

async function saveMoodToCloud(date, value){
  if(!currentUser) return;
  if(localStorage.getItem('pause_research_withdrawn')) return;
  try {
    const { error } = await PauseAPI.mood.save(date, value);
    if(error){ console.warn('Mood sync error:', error); _showSyncErrorToast(); }
    else _markSynced('moodLog', 'date', { date }, e => e.value === value);
  } catch(e){ console.warn('Mood sync error:', e); _showSyncErrorToast(); }
}

async function deleteMoodFromCloud(date){
  if(!currentUser) return;
  try {
    const { error } = await PauseAPI.mood.remove(date);
    if(error){ console.warn('Mood delete error:', error); _showSyncErrorToast(); }
  } catch(e){ console.warn('Mood delete error:', e); _showSyncErrorToast(); }
}

async function saveScreenTimeToCloud(date, hours){
  if(!currentUser) return;
  if(localStorage.getItem('pause_research_withdrawn')) return;
  try {
    const { error } = await PauseAPI.screentime.save(date, hours);
    if(error){ console.warn('ScreenTime sync error:', error); _showSyncErrorToast(); }
    else _markSynced('screenTimeLog', 'date', { date }, e => e.hours === hours);
  } catch(e){ console.warn('ScreenTime sync error:', e); _showSyncErrorToast(); }
}

async function saveChallengeStateToCloud(){
  if(!currentUser) return;
  if(localStorage.getItem('pause_research_withdrawn')) return;
  try {
    const ws = parseInt(localStorage.getItem('challengeWeekStart')   || '0', 10);
    const wn = parseInt(localStorage.getItem('currentWeekNum')       || '1', 10);
    const wc = parseInt(localStorage.getItem('challengeWeeksCompleted')||'0', 10);
    const ms = parseInt(localStorage.getItem('maxChallengeStreak')   || '0', 10);
    const pack      = safeJsonParse('currentChallengePack', null);
    const completed = safeJsonParse('pauseChallenge', []);
    const { error } = await PauseAPI.challenge.save({
      week_start:        ws || null,
      current_week_num:  wn,
      weeks_completed:   wc,
      max_streak:        ms,
      current_pack:      pack,
      completed_indices: completed
    });
    if(error){ console.warn('Challenge sync error:', error); _showSyncErrorToast(); }
  } catch(e){ console.warn('Challenge sync error:', e); _showSyncErrorToast(); }
}

// ============================================================
// FIX B: ON-LOGIN FETCH
// Pulls every per-user data type we sync to the cloud, writes it back into
// localStorage + in-memory state, and re-renders dependent views. Idempotent
// — safe to call multiple times. Falls through silently on any per-table
// failure so a single missing table doesn't block the rest.
//
// TODO v1.1: handle offline-then-login merge by timestamp.
// Right now this is server-wins: any local-only data created BEFORE the user
// signs in (e.g. journaled offline) is overwritten by what's on the server.
// The right fix is to merge the two by per-row timestamp / created_at, keeping
// whichever side is newer. Deferred to v1.1 to keep this change focused.
// ============================================================
function _profileFromCloudRow(row){
  return {
    age:                row.age,
    gender:             row.gender,
    education:          row.education,
    occupation:         row.occupation,
    study_field:        row.study_field,
    college_name:       row.college_name,
    profession_role:    row.profession_role,
    work_mode:          row.work_mode,
    workplace:          row.workplace,
    hc_department:      row.hc_department,
    it_company:         row.it_company,
    it_department:      row.it_department,
    govt_org:           row.govt_org,
    govt_department:    row.govt_department,
    other_org:          row.other_org,
    country:            row.country,
    residence_type:     row.residence_type,
    living_situation:   row.living_situation,
    primary_device:     row.primary_device,
    daily_screentime:   row.daily_screentime,
    avg_sleep:          row.avg_sleep,
    self_rated_health:  row.self_rated_health,
    chronic_illness:    row.chronic_illness,
    physical_activity:  row.physical_activity,
    prev_detox_attempt: row.prev_detox_attempt,
    referral_source:    row.referral_source,
    followup_consent:   row.followup_consent,
    terms_version:      row.terms_version || '1.0',
    createdAt:          row.created_at  || new Date().toISOString(),
    updatedAt:          row.updated_at  || null
  };
}

// PERSONALIZATION-V2: defensive validator for incoming remote packs.
// Any pack that claims metaVersion 2 must have a 6-element disorderOrder
// array, a string startedAt, and (if present) a string impactModule.
// Legacy packs with no metaVersion field are accepted unconditionally
// (the renderer handles them via legacy code path).
function _isValidPack(p){
  if(!p || typeof p !== 'object') return false;
  if(!Array.isArray(p.days)) return false;
  if(p.metaVersion === 2){
    if(!Array.isArray(p.disorderOrder) || p.disorderOrder.length !== 6) return false;
    if(p.impactModule != null && typeof p.impactModule !== 'string') return false;
    if(typeof p.startedAt !== 'string') return false;
  }
  return true;
}

// ---- Entries that the cloud does not hold yet ----
// Each new entry is marked with whose it is: the signed-in user's id, or
// 'guest'. The mark goes when the cloud confirms the save. At sign-in a guest's
// entries join the account that signs in; entries marked for another user are
// never merged or uploaded.
function _entryOwner(){ return currentUser ? currentUser.id : 'guest'; }

function _isSame(a, b, field){ return String(a[field]) === String(b[field]); }

function _markSynced(key, field, saved, same){
  const list = safeJsonParse(key, []);
  if(!Array.isArray(list)) return;
  const e = list.find(x => x && _isSame(x, saved, field));
  if(!e || !e.unsynced || !same(e)) return; // changed again while saving
  delete e.unsynced;
  localStorage.setItem(key, JSON.stringify(list));
}

// Puts the cloud's list on this device and keeps the entries it lacks.
// Returns those entries, for upload.
function _mergeCloudList(key, remote, field, userId, when){
  const read = k => { const v = safeJsonParse(k, []); return Array.isArray(v) ? v.filter(Boolean) : []; };
  const parked = key + '_unsynced_';
  const all = [...read(key), ...read(parked + userId)];
  localStorage.removeItem(parked + userId);
  // On a shared phone, set aside what another account has not uploaded yet.
  const local = [];
  all.forEach(e => {
    if(!e.unsynced || e.unsynced === 'guest' || e.unsynced === userId) local.push(e);
    else localStorage.setItem(parked + e.unsynced, JSON.stringify([...read(parked + e.unsynced), e]));
  });
  const mine = local.filter(e => e.unsynced === 'guest' || e.unsynced === userId);
  mine.forEach(e => { e.unsynced = userId; });
  if(!remote.length){
    // An empty cloud list leaves what is on the device in place.
    if(all.length) localStorage.setItem(key, JSON.stringify(local));
    return mine;
  }
  const rest = field ? remote.filter(r => !mine.some(e => _isSame(e, r, field))) : remote;
  const merged = [...mine, ...rest].sort((a, b) => (Date.parse(when(b)) || 0) - (Date.parse(when(a)) || 0));
  localStorage.setItem(key, JSON.stringify(merged));
  return mine;
}

// Each entry resolves to a plain { data, error } pair. `userId` is no longer
// used to scope anything — the proxy derives ownership from the session token —
// but it is still the key for the per-user localStorage namespace.
async function loadAllUserDataFromCloud(userId){
  if(!userId) return;

  const unwrap = (promise, key) => promise.then(
    ({ data, error }) => ({ data: error ? null : (data ? data[key] : null), error: error || null }),
    (e) => ({ data: null, error: e })
  );

  const [profileR, assessR, logR, weeklyR, moodR, stR, chR] = await Promise.all([
    unwrap(PauseAPI.profile.get(),      'profile'),
    unwrap(PauseAPI.assessments.list(), 'assessments'),
    unwrap(PauseAPI.logbook.list(),     'entries'),
    unwrap(PauseAPI.weekly.latest(),    'checkin'),
    unwrap(PauseAPI.mood.list(),        'moods'),
    unwrap(PauseAPI.screentime.list(),  'entries'),
    unwrap(PauseAPI.challenge.get(),    'state')
  ]);

  // ---- Profile: only adopt remote if local missing/empty (local is most up-to-date if present) ----
  try {
    if(!profileR.error && profileR.data){
      const localRaw = localStorage.getItem('pause_profile_' + userId);
      const localEmpty = !localRaw || (() => { try { const p = JSON.parse(localRaw); return !p || !p.age; } catch(e){ return true; } })();
      if(localEmpty){
        userProfile = _profileFromCloudRow(profileR.data);
        localStorage.setItem('pause_profile_' + userId, JSON.stringify(userProfile));
      }
    } else if(profileR.error){
      console.warn('Profile fetch error:', profileR.error); _showSyncErrorToast();
    }
  } catch(e){ console.warn('Profile fetch error:', e); _showSyncErrorToast(); }

  // ---- Assessments → rebuild pauseV2History + latest snapshot ----
  try {
    if(!assessR.error && Array.isArray(assessR.data) && assessR.data.length){
      const rows = assessR.data;
      const history = rows.map(r => ({
        dws:      r.dws_score,
        hws:      r.hws_score,
        disorder: r.disorder_scores || {},
        impact:   r.impact_scores   || {},
        date:     new Date(r.created_at || Date.now()).toLocaleDateString('en-IN', { day:'numeric', month:'short', year:'numeric' })
      }));
      _mergeCloudList('pauseV2History', history, null, userId, e => e.date);
      const latest = safeJsonParse('pauseV2History', history)[0];
      if(latest){
        if(typeof disorderScores !== 'undefined') disorderScores = latest.disorder || {};
        if(typeof impactScores   !== 'undefined') impactScores   = latest.impact   || {};
        if(typeof dwsScore       !== 'undefined') dwsScore       = (latest.dws ?? null);
        if(typeof hwsScore       !== 'undefined') hwsScore       = (latest.hws ?? null);
        if(typeof saveScoresLocal === 'function') saveScoresLocal();
        // FIX (May 2026): refresh UI after the async cloud sync. Without this,
        // the home pills stayed stuck at the initial "--" placeholder while
        // the modal (which reads the live globals at click-time) showed the
        // actual loaded score — causing a confusing desync where the pill
        // and the modal disagreed about the user's current HWS/DWS.
        if(typeof updateDWSDisplay      === 'function') updateDWSDisplay();
        if(typeof updateHWSDisplay      === 'function') updateHWSDisplay();
        if(typeof renderHomeDisorders   === 'function') renderHomeDisorders();
      }
    } else if(!assessR.error && Array.isArray(assessR.data)){
      _mergeCloudList('pauseV2History', [], null, userId, e => e.date);
    } else if(assessR.error){
      console.warn('Assessments fetch error:', assessR.error); _showSyncErrorToast();
    }
  } catch(e){ console.warn('Assessments fetch error:', e); _showSyncErrorToast(); }

  // ---- UrgeLog ----
  // No cloud sync: UrgeLog was not part of the Postbase migration and has no
  // authorization policy to port, so the proxy has no endpoint for it and the
  // urge journal is device-local until the table exists. See PR notes.

  // ---- Logbook ----
  try {
    // BUG-002 FIX: keep entries on this device that the cloud lacks, and send them.
    if(!logR.error && Array.isArray(logR.data)){
      const entries = logR.data.map(r => ({
        id:        String(r.id),
        date:      r.date,
        promptIdx: 0,
        prompt:    r.prompt || '',
        text:      r.text   || '',
        createdAt: r.created_at
      }));
      _mergeCloudList('pauseLogbook', entries, 'id', userId, e => e.createdAt || e.date)
        .forEach(e => saveLogToCloud(e));
    }
  } catch(e){ console.warn('Logbook fetch error:', e); }

  // ---- WeeklyCheckin (latest only) ----
  try {
    if(!weeklyR.error && weeklyR.data){
      const r = weeklyR.data;
      localStorage.setItem('pause_weekly_checkin', JSON.stringify({
        lastShown: r.checked_at,
        responses: { q1: r.q1, q2: r.q2, q3: r.q3 }
      }));
    }
  } catch(e){ console.warn('WeeklyCheckin fetch error:', e); }

  // ---- MoodLog ----
  try {
    // BUG-002 FIX: keep entries on this device that the cloud lacks, and send them.
    if(!moodR.error && Array.isArray(moodR.data)){
      const moodLog = moodR.data.map(r => ({ date: r.date, value: r.value }));
      _mergeCloudList('moodLog', moodLog, 'date', userId, e => e.date)
        .forEach(e => saveMoodToCloud(e.date, e.value));
    }
  } catch(e){ console.warn('MoodLog fetch error:', e); }

  // ---- ScreenTime ----
  try {
    // BUG-002 FIX: keep entries on this device that the cloud lacks, and send them.
    if(!stR.error && Array.isArray(stR.data)){
      const log = stR.data.map(r => ({ date: r.date, hours: r.hours }));
      _mergeCloudList('screenTimeLog', log, 'date', userId, e => e.date)
        .forEach(e => saveScreenTimeToCloud(e.date, e.hours));
    }
  } catch(e){ console.warn('ScreenTime fetch error:', e); }

  // ---- ChallengeState (single row) ----
  try {
    if(!chR.error && chR.data){
      const r = chR.data;
      if(r.week_start)                  localStorage.setItem('challengeWeekStart',     String(r.week_start));
      if(r.current_week_num != null)    localStorage.setItem('currentWeekNum',         String(r.current_week_num));
      if(r.weeks_completed != null)     localStorage.setItem('challengeWeeksCompleted',String(r.weeks_completed));
      if(r.max_streak != null)          localStorage.setItem('maxChallengeStreak',     String(r.max_streak));
      // PERSONALIZATION-V2: validate shape before persisting. V2 packs
      // require disorderOrder to be a 6-element array; malformed packs
      // are rejected so progress.js doesn't have to defend against them
      // mid-render. Legacy packs without metaVersion are accepted as-is
      // (they render via the legacy path in _dayCardHtml).
      if(r.current_pack && _isValidPack(r.current_pack)){
        localStorage.setItem('currentChallengePack', JSON.stringify(r.current_pack));
      }
      // CHALLENGE-DAY-LOCK: accept either legacy Array<number> or current
      // Array<{idx, day}>. Stuff straight into localStorage either way —
      // _readChallengeTicks in progress.js normalises legacy entries on
      // first read. Validate every element is one of the two recognised
      // shapes so a corrupt/foreign value can't slip through.
      if(Array.isArray(r.completed_indices) && r.completed_indices.every(e =>
        typeof e === 'number' || (e && typeof e === 'object' && typeof e.idx === 'number')
      )) localStorage.setItem('pauseChallenge', JSON.stringify(r.completed_indices));
    }
  } catch(e){ console.warn('ChallengeState fetch error:', e); }

  // ---- Re-render everything that depends on the freshly-loaded data ----
  try { if(typeof updateDWSDisplay      === 'function') updateDWSDisplay();      } catch(e){}
  try { if(typeof renderHomeDisorders   === 'function') renderHomeDisorders();   } catch(e){}
  try { if(typeof renderProgress        === 'function') renderProgress();        } catch(e){}
  try { if(typeof renderChallenge       === 'function') renderChallenge();       } catch(e){}
  try { if(typeof checkAndAwardBadges   === 'function') checkAndAwardBadges();   } catch(e){}
  try { if(typeof renderBadges          === 'function') renderBadges();          } catch(e){}
  try { if(typeof renderMoodCheck       === 'function') renderMoodCheck();       } catch(e){}
  try { if(typeof renderMotivationCard  === 'function') renderMotivationCard();  } catch(e){}
  try { if(typeof renderScreenTimeSection === 'function') renderScreenTimeSection(); } catch(e){}
  try { if(typeof renderUrgeJournal     === 'function') renderUrgeJournal();     } catch(e){}
  try { if(typeof renderAssessMenu      === 'function') renderAssessMenu();      } catch(e){}
}

function showUserModal(){
  if(!currentUser){ openLoginFlow(); return; }
  document.getElementById('userModalContent').innerHTML = `
    <div class="modal-title">👤 ${currentUser.email}</div>
    ${userProfile.age ? `<div style="font-size:13px;color:var(--muted);margin-bottom:16px">Age: ${userProfile.age} · ${userProfile.gender} · ${userProfile.occupation}<br>${userProfile.country} · ${userProfile.primary_device}</div>` : '<div style="font-size:13px;color:var(--muted);margin-bottom:16px">Profile not yet set up.</div>'}
  `;
  openModal('userModal');
}

// ============================================================
// BUG14 FIX: Run these database migrations before deploying new features
// ============================================================
// -- UrgeLog table (Feature 1)
// CREATE TABLE IF NOT EXISTS "UrgeLog" (
//   id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
//   user_id uuid REFERENCES auth.users(id),
//   disorder text, trigger text, resisted boolean,
//   logged_at timestamptz DEFAULT now()
// );
// ALTER TABLE "UrgeLog" ENABLE ROW LEVEL SECURITY;
// CREATE POLICY "Users manage own urges" ON "UrgeLog"
//   USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
//
// -- WeeklyCheckin table (Feature 2)
// CREATE TABLE IF NOT EXISTS "WeeklyCheckin" (
//   id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
//   user_id uuid REFERENCES auth.users(id),
//   q1 text, q2 text, q3 text,
//   checked_at timestamptz DEFAULT now()
// );
// ALTER TABLE "WeeklyCheckin" ENABLE ROW LEVEL SECURITY;
// CREATE POLICY "Users manage own checkins" ON "WeeklyCheckin"
//   USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
// ============================================================

// ============================================================
// SAVE ASSESSMENT TO THE CLOUD
// ============================================================
async function saveAssessmentToCloud(historyId){
  if(!currentUser) return;
  if(localStorage.getItem('pause_research_withdrawn')) return; // BUG19 FIX: respect withdrawal

  // Read the active research-consent value recorded at signup (never pre-filled, never assumed)
  let researchConsented = false;
  let consentVersion = '2.5';
  let consentTimestamp = null;
  try {
    const rc = JSON.parse(localStorage.getItem('pause_research_consent') || 'null');
    if(rc && rc.consented === true){
      researchConsented = true;
      consentVersion = rc.consent_version || '2.5';
      consentTimestamp = rc.timestamp || null;
    }
  } catch(e){}
  // Defensive: if for any reason research was not actively consented, do not write a row.
  if(!researchConsented) return;

  try {
    // user_id is omitted deliberately — the proxy stamps it from the caller's
    // validated session token and ignores any id sent from the browser.
    const { data, error } = await PauseAPI.assessments.create({
      // email REMOVED — IEC §13 identifier separation: name/email/phone not in research export.
      disorder_scores:    disorderScores,
      impact_scores:      impactScores,
      dws_score:          dwsScore,
      hws_score:          hwsScore,
      research_consent:   true,                   // user actively consented (guarded above)
      consent_version:    consentVersion,         // IEC §13 version control
      consent_timestamp:  consentTimestamp,
      terms_version:      '1.0',
      app_version:        '5.0.1',                // IEC §13 version control — bump on each release
      scale_version:      'CSS-12 v2019 · BSMAS v2016 · SVAS-6 v2022 · GDT-4 v2021 · PCUS-11 v2024 · BWAS v2012',
      created_at:         new Date().toISOString(),
      // Demographics
      age:                userProfile.age || null,
      gender:             userProfile.gender || null,
      education:          userProfile.education || null,
      occupation:         userProfile.occupation || null,
      country:            userProfile.country || null,
      residence_type:     userProfile.residence_type || null,
      living_situation:   userProfile.living_situation || null,
      // Digital habits
      primary_device:     userProfile.primary_device || null,
      daily_screentime:   userProfile.daily_screentime || null,
      // Health
      avg_sleep:          userProfile.avg_sleep || null,
      self_rated_health:  userProfile.self_rated_health || null,
      chronic_illness:    userProfile.chronic_illness || null,
      physical_activity:  userProfile.physical_activity || null,
      // Research meta
      prev_detox_attempt: userProfile.prev_detox_attempt || null,
      referral_source:    userProfile.referral_source || null,
      followup_consent:   userProfile.followup_consent || null,
      study_code:         _getStoredStudyCode()
    });

    // Store row ID so Stage 2 post-assessment UPDATE can target the correct row
    if(!error && data && data.id){
      _markSynced('pauseV2History', 'id', { id: historyId }, () => true);
      localStorage.setItem('pause_last_assessment_id', data.id);
    }
  } catch(e){ console.log('Assessment save error:', e); }
}

// ============================================================
// STAGE 2: POST-ASSESSMENT RESEARCH DATA
// ============================================================
// True only for someone who is signed in, chose "Yes" to research, and has not
// withdrawn. These are the same three checks saveAssessmentToCloud() makes.
function isResearchParticipant(){
  if(!currentUser) return false;
  if(localStorage.getItem('pause_research_withdrawn')) return false;
  const rc = safeJsonParse('pause_research_consent', null);
  return !!(rc && rc.consented === true);
}

async function savePostAssessmentData(){
  // Consent can change while the questions are open (sign-out or withdrawal).
  // Close quietly: nothing is stored, sent, or thanked for.
  if(!isResearchParticipant()){
    closeModal('postAssessmentModal');
    return;
  }

  const questions = document.querySelectorAll('#postAssessQuestions .post-assess-q');
  const answers = {};
  let allAnswered = true;
  questions.forEach((qEl, i) => {
    const selected = qEl.querySelector('.form-option.selected');
    if(!selected){ allAnswered = false; return; }
    answers['post_q' + (i + 1)] = selected.dataset.value;
  });

  if(!allAnswered){
    showToast('Please answer all 3 questions before submitting.');
    return;
  }

  answers['post_assess_disorder'] = postAssessDisorderId;
  localStorage.setItem('pause_post_assess_' + (postAssessDisorderId || 'unknown'), JSON.stringify(answers));

  if(currentUser){
    try {
      const rowId = localStorage.getItem('pause_last_assessment_id');
      if(rowId){
        await PauseAPI.assessments.saveAnswers(rowId, answers);
      }
    } catch(e){ console.log('Stage 2 update error:', e); }
  }

  closeModal('postAssessmentModal');
  showToast('🔬 Thank you for contributing to research!');
}

// ============================================================
// FEEDBACK
// ============================================================
let feedbackRating = 0;
let feedbackCategory = '';

function selectFeedbackRating(val){
  feedbackRating = val;
  const labels = ['','😞 Poor','😐 Fair','🙂 Good','😊 Great','🤩 Excellent'];
  document.querySelectorAll('.feedback-star').forEach((s, i) => {
    s.classList.toggle('active', i < val);
  });
  const lbl = document.getElementById('feedbackRatingLabel');
  if(lbl) lbl.textContent = labels[val] || 'Tap to rate';
}

function selectFeedbackCategory(value, btn){
  feedbackCategory = value;
  document.querySelectorAll('#feedbackCategoryOptions .form-option').forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
}

async function submitFeedback(){
  const msg   = (document.getElementById('feedbackMessage')?.value || '').trim();
  const email = (document.getElementById('feedbackEmail')?.value || '').trim();
  const errEl = document.getElementById('feedbackError');

  if(!msg){
    if(errEl){ errEl.textContent = 'Please add a message before submitting.'; errEl.style.display = 'block'; }
    return;
  }
  if(!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
    if(errEl){ errEl.textContent = 'Please enter a valid email address.'; errEl.style.display = 'block'; }
    return;
  }
  // Feedback rows are owner-scoped on the new backend, so there is no
  // anonymous insert path any more. Say so plainly rather than showing a
  // success message for a submission that was never stored — this form is also
  // the DPDP grievance and data-deletion channel.
  if(!currentUser){
    if(errEl){
      errEl.textContent = 'Please sign in first — feedback is now linked to your account so we can respond and action data requests.';
      errEl.style.display = 'block';
    }
    return;
  }

  if(errEl) errEl.style.display = 'none';

  const submitBtn = document.getElementById('feedbackSubmitBtn');
  if(submitBtn){ submitBtn.disabled = true; submitBtn.textContent = 'Sending…'; }

  const payload = {
    rating:    feedbackRating || null,
    category:  feedbackCategory || 'General feedback',
    message:   msg,
    contact_email: email || null,
    app_version: '5.0.1',
    created_at: new Date().toISOString()
  };

  let saved = false;
  try {
    const { error } = await PauseAPI.feedback.send(payload);
    if(!error) saved = true;
  } catch(e){ console.log('Feedback save error:', e); }

  // Show success regardless (offline-resilient)
  const _fbSuccess = document.getElementById('feedbackSuccess');
  if(_fbSuccess) _fbSuccess.style.display = 'block';
  if(submitBtn) submitBtn.style.display = 'none';

  // Reset form state for next use
  feedbackRating = 0;
  feedbackCategory = '';
  if(document.getElementById('feedbackMessage')) document.getElementById('feedbackMessage').value = '';
  if(document.getElementById('feedbackEmail')) document.getElementById('feedbackEmail').value = '';
  document.querySelectorAll('.feedback-star').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('#feedbackCategoryOptions .form-option').forEach(b => b.classList.remove('selected'));
  const rLabel = document.getElementById('feedbackRatingLabel');
  if(rLabel) rLabel.textContent = 'Tap to rate';

  // Re-show form after 4s so user can submit again if needed
  setTimeout(() => {
    const s = document.getElementById('feedbackSuccess');
    const b = document.getElementById('feedbackSubmitBtn');
    if(s) s.style.display = 'none';
    if(b){ b.style.display = 'block'; b.disabled = false; b.textContent = 'Send Feedback →'; }
  }, 4000);
}

// ============================================================
// LOGIN FLOW
// ============================================================
function openLoginFlow(){
  // Show T&C if never accepted; go straight to sign-in if returning user
  const alreadyAccepted = localStorage.getItem('pause_terms_accepted');
  if(alreadyAccepted){
    openModal('loginModal');
  } else {
    openModal('termsModal');
  }
}

// Active research-consent choice tracker (set by clicking one of the two cards
// in the T&C modal; null until user actively picks Yes or No). The IEC §13
// architecture requires an ACTIVE choice — silent skipping is not consent and
// not refusal; it is no record at all, and we will not let the flow proceed.
let _researchConsentChoice = null;

// ------------------------------------------------------------
// STUDY / COLLABORATION CODE
// Validated LIVE against the `StudyCodes` table via the proxy (columns:
// code [pk], label, active). Blank is allowed (no cohort). Stored uppercased.
// _studyCodeValid gates the Continue button only when a NON-BLANK code is
// typed — a blank field is always allowed.
//
// To add a cohort: insert a row in StudyCodes on the backend.
// To close enrolment: set that row's `active` to false. No app release needed.
// ------------------------------------------------------------
let _studyCode = null;        // final accepted code (uppercased) or null
let _studyCodeValid = true;   // true when field is blank OR matches an active code
let _studyCodeChecking = false;
let _studyCodeDebounce = null;

async function _lookupStudyCode(code){
  // Returns the label string if the code exists AND is active, else null.
  try {
    const { data, error } = await PauseAPI.studyCode.check(code);
    if(error){ console.warn('StudyCode lookup error:', error); return undefined; } // undefined = lookup failed
    return data && data.valid ? (data.label || code) : null; // null = not found / inactive
  } catch(e){ console.warn('StudyCode lookup error:', e); return undefined; }
}

function onStudyCodeInput(el){
  const raw = (el.value || '').trim().toUpperCase();
  el.value = raw; // keep field visually uppercased
  const msg = document.getElementById('studyCodeMsg');

  if(raw === ''){
    _studyCode = null; _studyCodeValid = true; _studyCodeChecking = false;
    if(_studyCodeDebounce){ clearTimeout(_studyCodeDebounce); }
    if(msg){ msg.textContent = ''; }
    el.style.borderColor = '';
    return;
  }

  // While we wait for the debounced network check, treat as not-yet-valid so a
  // fast tapper can't slip an unverified code through.
  _studyCode = null; _studyCodeValid = false; _studyCodeChecking = true;
  if(msg){ msg.textContent = 'Checking…'; msg.style.color = 'var(--muted)'; }
  el.style.borderColor = '';

  if(_studyCodeDebounce){ clearTimeout(_studyCodeDebounce); }
  _studyCodeDebounce = setTimeout(async () => {
    const result = await _lookupStudyCode(raw);
    // Ignore if the field changed while we were waiting
    if((el.value || '').trim().toUpperCase() !== raw) return;
    _studyCodeChecking = false;
    if(result === undefined){
      // Network/RLS failure — don't hard-block; allow but warn.
      _studyCode = null; _studyCodeValid = true;
      if(msg){ msg.textContent = '⚠️ Could not verify code (offline?). You may continue.'; msg.style.color = '#d97706'; }
      el.style.borderColor = '#d97706';
    } else if(result === null){
      _studyCode = null; _studyCodeValid = false;
      if(msg){ msg.textContent = '⚠️ Code not recognised. Check with your college, or leave blank.'; msg.style.color = '#e74c3c'; }
      el.style.borderColor = '#e74c3c';
    } else {
      _studyCode = raw; _studyCodeValid = true;
      if(msg){ msg.textContent = '✅ ' + result; msg.style.color = '#2ecc71'; }
      el.style.borderColor = '#2ecc71';
    }
  }, 450);
}

function _getStoredStudyCode(){
  // Single source of truth: the consent record written at sign-in.
  try {
    const rc = JSON.parse(localStorage.getItem('pause_research_consent') || 'null');
    if(rc && rc.consented === true && rc.study_code){ return rc.study_code; }
  } catch(e){}
  return null;
}

// Persist a study code chosen AFTER sign-in (via Edit Profile) back into the
// consent record, so future assessments get tagged too. Only meaningful when
// the user has consented to research.
function _setStoredStudyCode(code){
  try {
    const rc = JSON.parse(localStorage.getItem('pause_research_consent') || 'null');
    if(rc && rc.consented === true){
      rc.study_code = code || null;
      localStorage.setItem('pause_research_consent', JSON.stringify(rc));
    }
  } catch(e){}
}

// Edit-modal study-code validation. Mirrors onStudyCodeInput but targets the
// edit-* fields and updates _editStudyCode / _editStudyCodeValid.
let _editStudyCode = null;
let _editStudyCodeValid = true;
let _editStudyCodeChecking = false;
let _editStudyCodeDebounce = null;

function onEditStudyCodeInput(el){
  const raw = (el.value || '').trim().toUpperCase();
  el.value = raw;
  const msg = document.getElementById('editStudyCodeMsg');
  if(raw === ''){
    _editStudyCode = null; _editStudyCodeValid = true; _editStudyCodeChecking = false;
    if(_editStudyCodeDebounce){ clearTimeout(_editStudyCodeDebounce); }
    if(msg){ msg.textContent = ''; }
    el.style.borderColor = '';
    return;
  }
  _editStudyCode = null; _editStudyCodeValid = false; _editStudyCodeChecking = true;
  if(msg){ msg.textContent = 'Checking…'; msg.style.color = 'var(--muted)'; }
  el.style.borderColor = '';
  if(_editStudyCodeDebounce){ clearTimeout(_editStudyCodeDebounce); }
  _editStudyCodeDebounce = setTimeout(async () => {
    const result = await _lookupStudyCode(raw);
    if((el.value || '').trim().toUpperCase() !== raw) return;
    _editStudyCodeChecking = false;
    if(result === undefined){
      _editStudyCode = null; _editStudyCodeValid = true;
      if(msg){ msg.textContent = '⚠️ Could not verify code (offline?). You may still save.'; msg.style.color = '#d97706'; }
      el.style.borderColor = '#d97706';
    } else if(result === null){
      _editStudyCode = null; _editStudyCodeValid = false;
      if(msg){ msg.textContent = '⚠️ Code not recognised. Check with your college, or leave blank.'; msg.style.color = '#e74c3c'; }
      el.style.borderColor = '#e74c3c';
    } else {
      _editStudyCode = raw; _editStudyCodeValid = true;
      if(msg){ msg.textContent = '✅ ' + result; msg.style.color = '#2ecc71'; }
      el.style.borderColor = '#2ecc71';
    }
  }, 450);
}

function selectResearchConsent(value){
  _researchConsentChoice = value;
  const yesEl = document.getElementById('rcYes');
  const noEl  = document.getElementById('rcNo');
  // Colors chosen so they render correctly in BOTH light and dark themes:
  // rgba backgrounds give a soft tint on either theme background; we do NOT
  // override the text colour (var(--text) adapts to the active theme).
  if(yesEl){
    if(value === 'yes'){ yesEl.style.borderColor = '#2ecc71'; yesEl.style.background = 'rgba(46,204,113,0.22)'; }
    else { yesEl.style.borderColor = ''; yesEl.style.background = 'rgba(255,255,255,0.04)'; }
  }
  if(noEl){
    if(value === 'no'){ noEl.style.borderColor = '#e74c3c'; noEl.style.background = 'rgba(231,76,60,0.22)'; }
    else { noEl.style.borderColor = ''; noEl.style.background = 'rgba(255,255,255,0.04)'; }
  }
  const err = document.getElementById('termsError');
  if(err) err.style.display = 'none';
}

async function acceptTermsAndLogin(){
  const err = document.getElementById('termsError');

  // SINGLE mandatory active choice. Picking either Yes or No constitutes:
  //   (a) acceptance of the Terms & Conditions and Privacy Policy (which are
  //       linked above the choice and identical in either path), AND
  //   (b) an explicit, recorded decision on research participation.
  // Silent skipping is NOT acceptable — IEC §13 + DPDP §6 require an active,
  // informed choice. Both Yes and No allow continued app use; only Yes writes
  // research data to the cloud.
  if(_researchConsentChoice !== 'yes' && _researchConsentChoice !== 'no'){
    if(err){ err.textContent = '⚠️ Please choose Yes or No to continue.'; err.style.display = 'block'; }
    ['rcYes', 'rcNo'].forEach(id => {
      const el = document.getElementById(id);
      if(el){ el.style.outline = '3px solid #c0392b'; setTimeout(() => { if(el) el.style.outline = ''; }, 1800); }
    });
    return;
  }
  if(err) err.style.display = 'none';

  // Study code: if a non-blank code was typed, it MUST match an active code.
  // Blank is always fine. If a check is still in flight, run it now and wait.
  const scEl = document.getElementById('studyCodeInput');
  if(scEl){
    const raw = (scEl.value || '').trim().toUpperCase();
    if(raw !== '' && (_studyCodeChecking || _studyCode !== raw)){
      const scMsg = document.getElementById('studyCodeMsg');
      if(scMsg){ scMsg.textContent = 'Checking…'; scMsg.style.color = 'var(--muted)'; }
      const result = await _lookupStudyCode(raw);
      if(result === undefined){ _studyCode = null; _studyCodeValid = true; }       // network fail → allow
      else if(result === null){ _studyCode = null; _studyCodeValid = false; }       // unknown → block
      else { _studyCode = raw; _studyCodeValid = true; if(scMsg){ scMsg.textContent = '✅ ' + result; scMsg.style.color = '#2ecc71'; } }
    }
  }
  if(!_studyCodeValid){
    const scMsg = document.getElementById('studyCodeMsg');
    if(scMsg){ scMsg.textContent = '⚠️ Please fix or clear the study code before continuing.'; scMsg.style.color = '#e74c3c'; }
    if(scEl){ scEl.style.outline = '3px solid #c0392b'; scEl.focus(); setTimeout(() => { if(scEl) scEl.style.outline = ''; }, 1800); }
    return;
  }

  // T&C acceptance is IMPLICIT in selecting either Yes or No (both paths agree
  // to the same standard terms; only research outcome differs). Record it.
  localStorage.setItem('pause_terms_accepted', JSON.stringify({
    accepted: true, timestamp: new Date().toISOString(), version: '1.0'
  }));

  // Record the EXPLICIT research consent decision (Yes or No). Both outcomes are
  // valid and both let the user continue using the app. Only "yes" writes
  // research data to the cloud.(enforced in saveAssessmentToCloud()).
  const researchConsented = (_researchConsentChoice === 'yes');
  localStorage.setItem('pause_research_consent', JSON.stringify({
    consented: researchConsented,
    decision: _researchConsentChoice,           // explicit 'yes' or 'no' — never blank
    study_code: researchConsented ? (_studyCode || null) : null, // cohort tag, only when consented
    timestamp: new Date().toISOString(),
    consent_version: '2.5'
  }));

  if(!researchConsented){
    localStorage.setItem('pause_research_withdrawn', JSON.stringify({timestamp:new Date().toISOString(), reason:'declined_at_signup'}));
  } else {
    localStorage.removeItem('pause_research_withdrawn');
  }

  closeModal('termsModal');
  setTimeout(() => openModal('loginModal'), 250);
}

// ============================================================
// MODALS
// ============================================================
function openModal(id){
  const el = document.getElementById(id);
  if(!el){ console.warn('[PAUSE] openModal: element not found:', id); return; }
  el.classList.add('open');

  // Always reset scroll to top on open (fixes "can't scroll up" bug)
  const sheet = el.querySelector('.modal-sheet, .modal-card');
  if(sheet) sheet.scrollTop = 0;

  // Reset the Yes/No research-consent choice every time terms modal opens
  // (no T&C checkbox to reset — T&C acceptance is now implicit in the Yes/No choice)
  if(id === 'termsModal'){
    // Clear active research-consent choice (force user to actively pick again)
    _researchConsentChoice = null;
    const yesEl = document.getElementById('rcYes');
    const noEl  = document.getElementById('rcNo');
    // Reset inline styles to '' so the original CSS-variable-based styling
    // (theme-adaptive border + background) takes over again.
    [yesEl, noEl].forEach(el => {
      if(el){ el.style.borderColor = ''; el.style.background = 'rgba(255,255,255,0.04)'; el.style.outline = ''; }
    });
    const err = document.getElementById('termsError');
    if(err) err.style.display = 'none';

    // Reset study-code field + trackers each time the modal opens
    _studyCode = null; _studyCodeValid = true; _studyCodeChecking = false;
    if(_studyCodeDebounce){ clearTimeout(_studyCodeDebounce); }
    const scEl = document.getElementById('studyCodeInput');
    if(scEl){ scEl.value = ''; scEl.style.borderColor = ''; scEl.style.outline = ''; }
    const scMsg = document.getElementById('studyCodeMsg');
    if(scMsg){ scMsg.textContent = ''; }
  }

  // Reset the sign-in sheet each time it opens: back to sign-in mode, no stale
  // error text, and never a password left sitting in the field.
  // (This replaces the BUG-006 Google Identity Services re-render workaround —
  // there is no third-party iframe to refresh any more.)
  if(id === 'loginModal'){
    const pw = document.getElementById('authPassword');
    if(pw) pw.value = '';
    if(typeof setAuthMode === 'function') setAuthMode('signin');
    _authError('');
    const pwForm = document.getElementById('passwordAuthForm');
    if(pwForm) pwForm.style.display = PASSWORD_AUTH_ENABLED ? 'block' : 'none';
    if(window.google && googleSignInInitialized) _renderGoogleButton();
  }
}
function closeModal(id){
  const el = document.getElementById(id);
  if(el) el.classList.remove('open');
}

// ============================================================
// FEATURE8: Informed consent re-confirmation (3 months)
// ============================================================
function checkReConsentNeeded(){
  const accepted = localStorage.getItem('pause_terms_accepted');
  if(!accepted) return; // handled by normal flow
  try{
    const data = JSON.parse(accepted);
    const acceptedAt = new Date(data.timestamp).getTime();
    const ninetyDays = 90*24*60*60*1000;
    const lastReconfirm = localStorage.getItem('pause_terms_reconfirmed');
    const lastCheck = lastReconfirm ? new Date(JSON.parse(lastReconfirm).timestamp).getTime() : acceptedAt;
    if(Date.now() - lastCheck > ninetyDays){
      setTimeout(()=>openModal('reConsentModal'), 2000);
    }
  }catch(e){}
}

function acceptReConsent(){
  localStorage.setItem('pause_terms_reconfirmed', JSON.stringify({
    timestamp: new Date().toISOString(), consent_version:'2.5'
  }));
  closeModal('reConsentModal'); // BUG16 FIX: close first so toast appears above, not under overlay
  showToast('Thank you for confirming — your research participation continues. 🙏');
}

function declineReConsent(){
  // User withdraws — clear research data flag, keep app usable
  localStorage.setItem('pause_research_withdrawn', JSON.stringify({timestamp:new Date().toISOString()}));
  // BUG14 FIX: reset re-consent clock so modal doesn't re-fire every session after withdrawal
  localStorage.setItem('pause_terms_reconfirmed', JSON.stringify({timestamp:new Date().toISOString(), consent_version:'2.5'}));
  closeModal('reConsentModal'); // BUG16 FIX: close modal BEFORE showToast so toast isn't hidden under overlay
  showToast('Understood. Your data will no longer be shared for research.');
}

// ============================================================
// IEC: Data deletion is request-based (DPDP Act §6 erasure right).
// Users request deletion via the feedback form (category
// "Data deletion request"); the investigator verifies and
// processes the deletion within 30 days. No instant self-deletion.
// ============================================================

// ============================================================
// FEATURE1: Urge Journal
// ============================================================
const URGE_LOG_KEY = 'pause_urge_log';

function logUrge(disorderId, trigger, resisted){
  const log = safeJsonParse(URGE_LOG_KEY, []);
  log.unshift({
    date: new Date().toISOString(),
    disorder: disorderId,
    trigger,
    resisted,
    id: Date.now()
  });
  if(log.length>200) log.splice(200);
  localStorage.setItem(URGE_LOG_KEY, JSON.stringify(log));
  // Device-local only: UrgeLog was not migrated to Postbase and has no
  // authorization policy, so the proxy exposes no endpoint for it.
  renderUrgeJournal();
  closeModal('urgeLogModal');
  showToast(resisted?'✅ Well done resisting that urge! 💪':'📝 Urge logged — awareness is the first step.');
}

function renderUrgeJournal(){
  const el=document.getElementById('urgeJournalList');
  if(!el) return;
  const log=safeJsonParse(URGE_LOG_KEY, []);
  if(!log.length){
    el.innerHTML='<div style="font-size:13px;color:var(--muted);text-align:center;padding:20px">No urges logged yet. Use the button above when you feel the urge to scroll, search, or game.</div>';
    return;
  }
  const TRIGGER_ICONS={'Boredom':'😴','Stress':'😰','Habit':'🔁','Procrastinating':'📚','Low mood':'😔','Social pressure':'👥','Other':'💭'};
  el.innerHTML=log.slice(0,30).map(entry=>{
    const d=DISORDERS.find(x=>x.id===entry.disorder);
    const tIcon=TRIGGER_ICONS[entry.trigger]||'💭';
    const date=new Date(entry.date);
    const timeStr=date.toLocaleDateString('en-IN',{day:'numeric',month:'short'})+' '+date.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'});
    return `<div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border)">
      <div style="width:36px;height:36px;border-radius:10px;background:${d?d.bg:'var(--bg)'};display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0">${d?d.icon:'⚡'}</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:12px;font-weight:700;color:var(--text)">${d?d.name:'Unknown'} — ${tIcon} ${entry.trigger}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px">${timeStr}</div>
      </div>
      <div style="font-size:18px">${entry.resisted?'✅':'📝'}</div>
    </div>`;
  }).join('');

  // Stats
  const total=log.length, resisted=log.filter(e=>e.resisted).length;
  const statsEl=document.getElementById('urgeJournalStats');
  if(statsEl){
    statsEl.innerHTML=`<div style="display:flex;gap:16px;padding:12px 0;margin-bottom:4px">
      <div style="text-align:center;flex:1"><div style="font-size:22px;font-weight:800;color:var(--accent)">${total}</div><div style="font-size:10px;color:var(--muted)">Total Logged</div></div>
      <div style="text-align:center;flex:1"><div style="font-size:22px;font-weight:800;color:#2ecc71">${resisted}</div><div style="font-size:10px;color:var(--muted)">Resisted</div></div>
      <div style="text-align:center;flex:1"><div style="font-size:22px;font-weight:800;color:var(--accent)">${total?Math.round((resisted/total)*100):0}%</div><div style="font-size:10px;color:var(--muted)">Resistance Rate</div></div>
    </div>`;
  }
}

function openUrgeLogModal(){
  renderUrgeJournal(); // BUG15 FIX: refresh stats before modal opens so data is current
  // Pre-fill disorder select with top disorder — BUG17 FIX: read AppGrades not in-memory disorderScores
  const grades = window.AppGrades ? window.AppGrades.load() : {};
  const topId = Object.keys(grades).length > 0
    ? Object.entries(grades).sort((a,b) => {
        const o = {severe:3,moderate:2,mild:1,'low risk':0,minimal:0};
        return (o[b[1]]||0) - (o[a[1]]||0);
      })[0][0]
    : (typeof getTopDisorder==='function' ? getTopDisorder() : 'cyberchondria');
  const sel=document.getElementById('urgeDisorderSelect');
  if(sel && topId !== 'default') sel.value=topId;
  openModal('urgeLogModal');
}

function submitUrgeLog(){
  const disorder=document.getElementById('urgeDisorderSelect')?.value;
  const trigger=document.querySelector('#urgeTriggerOptions .form-option.selected')?.dataset.value;
  const resisted=document.querySelector('#urgeResistedOptions .form-option.selected')?.dataset.value;
  if(!disorder||!trigger||resisted===undefined){
    showToast('Please fill in all fields before logging.'); return;
  }
  logUrge(disorder, trigger, resisted==='yes');
}

// dark mode removed
