// ============================================================
// RESULTS
// ============================================================

// IEC umbrella protocol §7 safety-net pathway: if ANY completed scale returns
// a "Severe" band, surface a non-pathologising banner pointing the user to
// professional help. Tele-MANAS (14416) is highlighted as a free, 24×7,
// government-of-India first step. Banner is hidden when no scale is Severe.
function renderSafetyNetBanner(){
  const el = document.getElementById('safetyNetBanner');
  if(!el) return;
  // Collect all disorders with a recorded (non-skipped) score that is Severe.
  const severe = DISORDERS.filter(d => {
    if(disorderScores[d.id] === undefined) return false;
    if(typeof skippedModules !== 'undefined' && skippedModules.has(d.id)) return false;
    const lvl = getLevel(d, disorderScores[d.id]);
    return lvl && lvl.label === 'Severe';
  });
  if(severe.length === 0){
    el.style.display = 'none';
    el.innerHTML = '';
    return;
  }
  // Build a list of severe areas (e.g. "Cyberchondria, Social Media")
  const areas = severe.map(d => d.name).join(', ');
  el.style.display = 'block';
  el.innerHTML = `
    <div style="margin:12px 0 14px;padding:16px;background:linear-gradient(135deg,rgba(255,71,87,0.18),rgba(192,57,43,0.12));border:1.5px solid rgba(255,71,87,0.55);border-radius:14px">
      <div style="font-size:14px;font-weight:800;color:#ff6b7a;margin-bottom:8px">🩺 We want to make sure you have support</div>
      <p style="font-size:12.5px;line-height:1.6;color:var(--text);margin:0 0 10px">
        Your score on <strong>${areas}</strong> is in the higher-severity range. This is a screening result — <strong>not a clinical diagnosis</strong> — but speaking with a qualified mental-health professional can help you understand what these patterns mean for you and what (if anything) to do next.
      </p>
      <div style="background:rgba(255,255,255,0.06);border-radius:10px;padding:11px 13px;margin:8px 0">
        <div style="font-size:11.5px;font-weight:700;color:var(--accent2);margin-bottom:6px">📞 Easy first step — free, 24×7, confidential</div>
        <div style="font-size:13px;line-height:1.7;color:var(--text)">
          <strong>Tele-MANAS</strong> (Government of India): <a href="tel:14416" style="color:var(--accent2);font-weight:800;text-decoration:none">14416</a><br>
          Or speak to a doctor, counsellor, or GP you trust.
        </div>
      </div>
      <p style="font-size:11px;line-height:1.55;color:var(--muted);margin:6px 0 0;font-style:italic">
        PAUSE is a screening and education tool only. It is not a diagnosis, treatment, or emergency service. If you are in immediate distress, please call a helpline now or go to your nearest hospital.
      </p>
    </div>`;
}

function renderResults(){
  if(dwsScore !== null){
    const s = getDWSStatus(dwsScore);
    document.getElementById('resultDWSNum').textContent = dwsScore;
    document.getElementById('resultDWSStatus').textContent = s.status;
  }
  // IEC §7 safety-net: render conditional referral banner if any scale is Severe
  renderSafetyNetBanner();
  const tags = document.getElementById('shareTags');
  const topDisorder = Object.entries(disorderScores).sort((a,b) => {
    const da=DISORDERS.find(d=>d.id===a[0]), db=DISORDERS.find(d=>d.id===b[0]);
    return ((b[1]-(db?.questions.length||0))/(db?.maxScore-(db?.questions.length||0)||1)) -
           ((a[1]-(da?.questions.length||0))/(da?.maxScore-(da?.questions.length||0)||1));
  }).slice(0,3);
  tags.innerHTML = topDisorder.map(([id]) => {
    const d = DISORDERS.find(x=>x.id===id);
    return d ? `<div class="share-tag">${d.icon} ${d.name}</div>` : '';
  }).join('');

  const dList = document.getElementById('resultDisorderList');
  if(Object.keys(disorderScores).length > 0){
    dList.innerHTML = DISORDERS.filter(d => disorderScores[d.id] !== undefined).map(d => {
      const score = disorderScores[d.id];
      // Skipped modules: show "Not applicable" — user said they don't engage in this behavior
      if(typeof skippedModules !== 'undefined' && skippedModules.has(d.id)){
        return `<div class="result-disorder-row" style="opacity:0.7">
          <div class="result-disorder-header">
            <div class="result-disorder-name">${d.icon} ${d.name}</div>
            <div class="result-level" style="background:rgba(150,150,150,0.15);color:var(--muted);font-weight:600;padding:6px 12px;font-size:12px;font-style:italic">Not applicable</div>
          </div>
          <div style="font-size:12px;color:var(--muted);margin-top:6px">You told us you don't engage in this behavior, so this area didn't need checking. Your overall DWS counts this as full wellness.</div>
        </div>`;
      }
      const level = getLevel(d, score);
      const pct = ((score - d.questions.length) / (d.maxScore - d.questions.length)) * 100;
      // Wellness % for display = 100 - severity %
      const wellnessPct = Math.round(100 - pct);
      return `<div class="result-disorder-row">
        <div class="result-disorder-header">
          <div class="result-disorder-name">${d.icon} ${d.name}</div>
          <div class="result-level" style="background:${level.bg};color:${level.color};font-weight:700;padding:6px 12px;font-size:13px">${level.label}</div>
        </div>
        <div class="result-bar-bg"><div class="result-bar-fill" style="width:${wellnessPct}%;background:${level.color}"></div></div>
        <div style="font-size:12px;color:var(--muted);margin-top:6px">Wellness in this area: <strong style="color:${level.color}">${wellnessPct}/100</strong></div>
        <details style="margin-top:6px">
          <summary style="font-size:11px;color:var(--muted);cursor:pointer;list-style:none">Raw scale score</summary>
          <div style="font-size:11px;color:var(--muted);margin-top:4px;padding-left:8px">${score} / ${d.maxScore} on the ${d.scale} scale</div>
        </details>
        <button class="explain-btn" onclick="showExplain('${d.id}')">💡 What does this mean?</button>
      </div>`;
    }).join('');
  } else {
    dList.innerHTML = '<div class="notice yellow"><div class="notice-title">No areas checked yet</div>Start a Full Check-up or tap any wellness area on the home screen to begin.</div>';
  }

  // BUG5 FIX: Populate share buttons for each scored disorder
  const shareButtonsEl = document.getElementById('disorderShareButtons');
  if(shareButtonsEl && Object.keys(disorderScores).length > 0){
    shareButtonsEl.innerHTML = '<div style="margin-top:12px"><div style="font-size:10px;font-weight:700;color:var(--muted);letter-spacing:1px;text-transform:uppercase;margin-bottom:8px">Share a result</div><div style="display:flex;flex-wrap:wrap;gap:6px">' +
      DISORDERS.filter(d => disorderScores[d.id] !== undefined).map(d =>
        `<button onclick="shareDisorderCard('${d.id}')" style="display:inline-flex;align-items:center;gap:5px;padding:6px 12px;border-radius:20px;border:1px solid ${d.color}40;background:${d.bg};color:${d.color};font-size:11px;font-weight:700;cursor:pointer;font-family:inherit">${d.icon} Share ${d.name}</button>`
      ).join('') + '</div></div>';
  }

  const iCard = document.getElementById('resultImpactCard');
  if(Object.keys(impactScores).length > 0){
    iCard.innerHTML = IMPACT_MODULES.map(m => {
      const score = impactScores[m.id] || 0, level = getImpactLevel(score);
      const moduleMax = m.questions.length * 4; // 20
      const impactPct = (score / moduleMax) * 100;
      const wellnessPct = Math.round(100 - impactPct);
      return `<div class="impact-row">
        <div class="impact-label">${m.icon} ${m.name}</div>
        <div class="impact-bar-bg"><div class="impact-bar-fill" style="width:${wellnessPct}%;background:${level.color}"></div></div>
        <div class="impact-value" style="color:${level.color};font-weight:700">${level.label}</div>
      </div>`;
    }).join('');
  } else {
    iCard.innerHTML = '<div style="font-size:13px;color:var(--muted)">Complete a Quick Check or Full Check-up to see how your digital habits are affecting your health.</div>';
  }

  renderActionPlan();
  renderHomeDisorders();
  // BUG4 FIX: renderProgress() removed — its DOM targets are in screen-progress not screen-results
  // Progress screen refreshes itself when navigated to via nav.js showScreen()

  // FIX 3 + FIX 7: After rendering results, persist grades & refresh CBT modules
  if(window.AppGrades && Object.keys(disorderScores).length > 0){
    const grades = {};
    DISORDERS.forEach(d => {
      if(disorderScores[d.id] !== undefined){
        const level = getLevel(d, disorderScores[d.id]);
        grades[d.id] = level.label.toLowerCase(); // 'minimal','mild','moderate','severe'
      }
    });
    window.AppGrades.save(grades);
    // Refresh CBT modules with new severity data
    if(typeof renderCBTSection === 'function') renderCBTSection();
  }

  if(!localStorage.getItem('notifPromptShown')){
    localStorage.setItem('notifPromptShown', 'true');
    setTimeout(() => renderPostAssessmentPrompt(), 5000);
  } else {
    renderPostAssessmentPrompt();
  }

  setTimeout(() => {
    DISORDERS.filter(d => disorderScores[d.id] !== undefined).forEach(d => {
      const el = document.getElementById('pct-' + d.id);
      if(el && typeof getPercentile === 'function'){
        const p = getPercentile(d.id, disorderScores[d.id]);
        if(p !== null) el.innerHTML = '📊 Higher than <strong style="color:var(--accent)">' + p + '%</strong> of PAUSE App users';
      }
    });
    // BUG12 FIX: always refresh tag content, don't skip if already exists
    if(dwsScore !== null && Object.keys(disorderScores).length === 6 && typeof getDWSPercentile === 'function'){
      const dp = getDWSPercentile(dwsScore);
      const shareCard = document.getElementById('shareCard');
      if(shareCard){
        let tag = document.getElementById('dwsPercentileTag');
        if(!tag){ tag=document.createElement('div'); tag.id='dwsPercentileTag'; tag.style.cssText='font-size:12px;color:rgba(255,255,255,0.7);margin-top:8px'; shareCard.appendChild(tag); }
        tag.innerHTML = dp != null
          ? '📊 Better than ' + dp + '% of all PAUSE App users'
          : '🌟 Among the first PAUSE App users!';
      }
    }
    // FEATURE3: Show before/after comparison if this is a recheck
    renderComparisonCard();
    // FEATURE13: Show correlation insights
    renderCorrelationInsights();
    // BUG3 FIX: wire trajectory badge check
    if(typeof checkTrajectoryBadge==='function') checkTrajectoryBadge();
  }, 100);
}

// M3 FIX: Safely resolve an impact score by partial ID, tolerating data.js ID mismatches
function _getImpactScore(partialKey){
  if(impactScores[partialKey] !== undefined) return impactScores[partialKey];
  if(typeof IMPACT_MODULES !== 'undefined'){
    const mod = IMPACT_MODULES.find(m => m.id && m.id.toLowerCase().includes(partialKey.toLowerCase()));
    if(mod && impactScores[mod.id] !== undefined) return impactScores[mod.id];
  }
  return 0;
}

function renderActionPlan(){
  const el = document.getElementById('resultActionPlan');
  const actions = [];
  DISORDERS.forEach(d => {
    if(disorderScores[d.id] === undefined) return;
    const level = getLevel(d, disorderScores[d.id]);
    // BUG8 FIX: 'Low Risk' is excluded (correct), but make the condition explicit
    const concernLabels = ['Severe','Moderate','Mild'];
    if(concernLabels.includes(level.label)){
      // Tips moved to TIPS_BY_DISORDER in data.js so the personalized
      // 7-day challenge pack (progress.js) can share the same content.
      // Each tip is now {text, cbtModuleId?} — cbtModuleId links to a
      // CBT_MODULES_V2 entry shown when the action card is tapped.
      const tipPool = TIPS_BY_DISORDER[d.id];
      if(tipPool){
        const count = level.label==='Severe'?5:level.label==='Moderate'?4:2; // Mild or unknown → 2
        tipPool.slice(0,count).forEach(tip => actions.push({
          icon: d.icon,
          text: tip.text,
          color: d.color,
          disorder: d.id,
          cbtModuleId: tip.cbtModuleId || null
        }));
      }
    }
  });
  if(_getImpactScore('sleep') > 5){
    actions.push({icon:'😴',text:'Keeping your phone charging outside the bedroom can make a surprising difference to your sleep quality.',color:'#7c5cbf'});
    actions.push({icon:'😴',text:'A gentle digital wind-down — no screens in the hour before bed — can really help you sleep more deeply.',color:'#7c5cbf'});
    actions.push({icon:'😴',text:'Enabling Night Shift or a blue light filter from 8pm onwards is a small change with a big impact.',color:'#7c5cbf'});
    actions.push({icon:'😴',text:'Try a 15-minute bedtime routine: dim lights, no phone, something light to read. Your sleep will thank you.',color:'#7c5cbf'});
  }
  if(_getImpactScore('attention') > 5){
    actions.push({icon:'🧠',text:'The Pomodoro technique — 25 minutes of focused work, then a 5-minute break — is a gentle way to rebuild concentration.',color:'#3d6fff'});
    actions.push({icon:'🧠',text:'Putting your phone face-down during tasks that need your full attention is simple but genuinely effective.',color:'#3d6fff'});
    actions.push({icon:'🧠',text:'Reading a physical book for even 20 minutes daily is a wonderful way to rebuild your focus gradually.',color:'#3d6fff'});
    actions.push({icon:'🧠',text:'Reducing notifications — keeping only calls and messages from people who matter — can give you back remarkable amounts of focus.',color:'#3d6fff'});
  }
  if(_getImpactScore('productivity') > 5){
    actions.push({icon:'⚡',text:'App timers like Forest or Focus Mode during your peak work hours can gently nudge your focus back where it belongs.',color:'#f5a623'});
    actions.push({icon:'⚡',text:'Writing down your 3 most important tasks each morning — before opening social media — is a small habit with a big payoff.',color:'#f5a623'});
    actions.push({icon:'⚡',text:'Batching emails and messages into two fixed daily windows frees up remarkable amounts of mental energy.',color:'#f5a623'});
    actions.push({icon:'⚡',text:'Keeping your phone in another room during your most important 2 hours of the day is one of the most effective things you can do.',color:'#f5a623'});
  }
  if(_getImpactScore('emotional') > 5){
    actions.push({icon:'❤️',text:'A 10-minute breathing or mindfulness pause before any screen session can transform how you feel during it.',color:'#ff4757'});
    actions.push({icon:'❤️',text:'Muting or unfollowing content that consistently leaves you feeling less-than is a genuinely kind act of self-care.',color:'#ff4757'});
    actions.push({icon:'❤️',text:'One screen-free social activity per week — a walk, a meal, a phone call — does wonders for your emotional wellbeing.',color:'#ff4757'});
    actions.push({icon:'❤️',text:'A few minutes of journaling before bed about how you felt today is a surprisingly powerful way to build self-awareness.',color:'#ff4757'});
  }
  actions.push({icon:'📊',text:'Check in with PAUSE App again in 4 weeks — you may be surprised how much can change.',color:'#00c9a7'});
  actions.push({icon:'💧',text:'Try drinking a glass of water every time you feel the urge to check your phone — it works better than you think.',color:'#00c9a7'});
  actions.push({icon:'🌿',text:'Even 20 minutes outdoors without your phone can meaningfully improve your mood and focus.',color:'#2ecc71'});
  actions.push({icon:'🛌',text:'Prioritising good sleep is one of the kindest things you can do for your digital health.',color:'#7c5cbf'});
  actions.push({icon:'👥',text:'Share your PAUSE score with someone you trust — talking about it makes change much more likely.',color:'#3d6fff'});

  if(actions.length === 0){
    actions.push({icon:'✅',text:'Your digital habits are looking healthy — that\'s something to feel genuinely good about. Keep going!',color:'#2ecc71'});
    actions.push({icon:'📅',text:'A quick check-up in 4 weeks will help you stay on track and see your progress.',color:'#3d6fff'});
  }

  // Stash the rendered actions globally so showActionPlanModule(idx)
  // (defined in cbt.js) can resolve the click target back to {disorder,
  // cbtModuleId, ...} without us having to encode all of it in onclick.
  const rendered = actions.slice(0, 12);
  window._actionPlanActions = rendered;

  // Inject the action-card hover/focus styles once. Inline styles can't do
  // :hover/:focus, so we add a tiny stylesheet on first render. The class
  // name is namespaced to avoid colliding with the existing .card rules.
  if(!document.getElementById('actionCardStyles')){
    const s = document.createElement('style');
    s.id = 'actionCardStyles';
    s.textContent = `
      .action-card-clickable{cursor:pointer;transition:transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;border:1px solid transparent}
      .action-card-clickable:hover{transform:translateY(-1px);box-shadow:0 4px 14px rgba(15,45,94,0.08)}
      .action-card-clickable:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(61,111,255,0.18)}
      .action-card-chevron{margin-left:auto;color:var(--muted);font-size:18px;flex-shrink:0;align-self:center}
    `;
    document.head.appendChild(s);
  }

  el.innerHTML = rendered.map((a,i) => `
    <div class="card action-card-clickable"
         role="button"
         tabindex="0"
         aria-label="${(a.text || '').replace(/"/g, '&quot;')}"
         onclick="showActionPlanModule(${i})"
         onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();showActionPlanModule(${i});}"
         style="display:flex;gap:12px;align-items:flex-start;margin-bottom:10px">
      <div style="width:36px;height:36px;border-radius:10px;background:${a.color}20;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0">${a.icon}</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:10px;font-weight:700;color:var(--muted);margin-bottom:4px">ACTION ${i+1}</div>
        <div style="font-size:13px;font-weight:500;color:var(--text);line-height:1.5">${a.text}</div>
      </div>
      <span class="action-card-chevron" aria-hidden="true">›</span>
    </div>`).join('');
}

function switchResultTab(tab){
  ['disorders','impact','actions'].forEach(t =>{
    const el=document.getElementById(`result-tab-${t}`);
    if(el) el.style.display=t===tab?'block':'none';
  });
  // BUG13 FIX: use data-tab attribute instead of DOM order index
  document.querySelectorAll('.tab[data-tab]').forEach(el=>
    el.classList.toggle('active', el.dataset.tab===tab)
  );
  // Fallback for tabs without data-tab (legacy)
  document.querySelectorAll('.tab:not([data-tab])').forEach((el,i)=>
    el.classList.toggle('active',['disorders','impact','actions'][i]===tab)
  );
}

// ============================================================
// EXPLAIN MODAL
// ============================================================
function showExplain(disorderId){
  const d = DISORDERS.find(x => x.id === disorderId);
  if(!d) return;
  const score = disorderScores[d.id];
  const level = getLevel(d, score);
  document.getElementById('explainTitle').textContent = `${d.icon} ${d.name}: ${level.label}`;
  document.getElementById('explainBody').innerHTML = `
    <p><strong>Your score:</strong> ${score} out of ${d.maxScore}</p>
    <p style="margin-top:8px">${level.desc}</p>
    <p style="margin-top:12px"><strong>Scale used:</strong> ${d.scaleRef}</p>
    ${d.id==='ai'?'<p style="margin-top:8px;font-size:12px;color:var(--muted)">⚠️ Note: PCUS-11 (Yu et al., 2024) is an emerging instrument originally validated in an East Asian sample. Cross-cultural validation in the Indian population is in progress under the PAUSE Study. Interpret your score as a screening indicator only.</p>':''}`;
  openModal('explainModal');
}

// ============================================================
// DWS MODAL
// ============================================================
function showDWSModal(){
  if(dwsScore !== null){
    const s = getDWSStatus(dwsScore);
    document.getElementById('modalDWSNum').textContent = dwsScore;
    document.getElementById('modalDWSStatus').textContent = s.status;
    document.getElementById('modalDWSStatus').style.color = s.color;

    const screened = Object.keys(disorderScores).length;
    const totalDisorders = DISORDERS.length; // 6

    // Sub-text: warn if partial data
    if(screened < totalDisorders){
      document.getElementById('modalDWSSub').textContent =
        `Based on ${screened} of ${totalDisorders} areas screened — complete a Full Check-up for your most accurate score.`;
      document.getElementById('modalDWSSub').style.color = '#d97706';
    } else {
      document.getElementById('modalDWSSub').textContent = s.sub;
      document.getElementById('modalDWSSub').style.color = '';
    }

    // Score breakdown
    let breakdown = '';
    if(screened > 0){
      breakdown = '<div style="margin-top:8px"><div class="section-label">Score Breakdown</div>';

      // Screened disorders
      DISORDERS.filter(d => disorderScores[d.id] !== undefined).forEach(d => {
        if(typeof skippedModules !== 'undefined' && skippedModules.has(d.id)){
          breakdown += `<div style="display:flex;justify-content:space-between;font-size:12px;padding:6px 0;border-bottom:1px solid var(--border);opacity:0.7">
            <span>${d.icon} ${d.name}</span>
            <span style="font-style:italic;color:var(--muted)">Not applicable</span>
          </div>`;
          return;
        }
        const level = getLevel(d, disorderScores[d.id]);
        breakdown += `<div style="display:flex;justify-content:space-between;font-size:12px;padding:6px 0;border-bottom:1px solid var(--border)">
          <span>${d.icon} ${d.name}</span>
          <span style="font-weight:700;color:${level.color}">${level.label}</span>
        </div>`;
      });

      // Unscreened disorders — shown greyed out
      const unscreened = DISORDERS.filter(d => disorderScores[d.id] === undefined);
      if(unscreened.length > 0){
        unscreened.forEach(d => {
          breakdown += `<div style="display:flex;justify-content:space-between;font-size:12px;padding:6px 0;border-bottom:1px solid var(--border);opacity:0.4">
            <span>${d.icon} ${d.name}</span>
            <span style="font-style:italic;color:var(--muted)">Not checked</span>
          </div>`;
        });
        breakdown += `<div style="font-size:11px;color:#d97706;margin-top:8px;padding:6px 10px;background:#fff8e1;border-radius:8px;">
          ⚠️ ${unscreened.length} area${unscreened.length > 1 ? 's' : ''} not yet screened — your DWS may improve or change after a Full Check-up.
        </div>`;
      }

      breakdown += '</div>';
    }
    document.getElementById('modalDWSBreakdown').innerHTML = breakdown;

    // Last-assessed timestamp on the DWS modal — helps the user see at a
    // glance whether their score is fresh or stale. Amber if >7 days old.
    const dwsTsEl = document.getElementById('modalDWSTimestamp');
    if(dwsTsEl){
      const dwsDate = (typeof getLastDWSDate === 'function') ? getLastDWSDate() : null;
      if(dwsDate){
        const stale = (typeof isAssessmentStale === 'function') && isAssessmentStale(dwsDate);
        dwsTsEl.textContent = `Last assessed ${formatRelativeTime(dwsDate)}`;
        dwsTsEl.style.color = stale ? '#d97706' : 'var(--muted)';
      } else {
        dwsTsEl.textContent = '';
      }
    }

  } else {
    document.getElementById('modalDWSNum').textContent = '--';
    document.getElementById('modalDWSStatus').textContent = 'Not checked yet';
    // BUG-022 FIX: reset modalDWSStatus colour too — without this, a coloured
    // status from a previous render (red/orange) leaks into the empty state.
    document.getElementById('modalDWSStatus').style.color = '';
    document.getElementById('modalDWSSub').textContent = 'Complete a check-up to see your Digital Wellness Score.';
    document.getElementById('modalDWSSub').style.color = '';
    document.getElementById('modalDWSBreakdown').innerHTML = '';
    const dwsTsEl = document.getElementById('modalDWSTimestamp');
    if(dwsTsEl) dwsTsEl.textContent = '';
  }
  openModal('dwsModal');
}

// ============================================================
// HWS MODAL
// ============================================================
function showHWSModal(){
  if(hwsScore !== null){
    const s = getHWSStatus(hwsScore);
    document.getElementById('modalHWSNum').textContent = hwsScore;
    document.getElementById('modalHWSStatus').textContent = s.status;
    document.getElementById('modalHWSStatus').style.color = s.color;

    const screened = Object.keys(impactScores).length;
    const totalModules = IMPACT_MODULES.length; // 4

    if(screened < totalModules){
      document.getElementById('modalHWSSub').textContent =
        `Based on ${screened} of ${totalModules} health areas — complete the Full Check-up for your most accurate score.`;
      document.getElementById('modalHWSSub').style.color = '#d97706';
    } else {
      document.getElementById('modalHWSSub').textContent = s.sub;
      document.getElementById('modalHWSSub').style.color = '';
    }

    // Module breakdown
    let breakdown = '';
    if(screened > 0){
      breakdown = '<div style="margin-top:8px"><div class="section-label">Score Breakdown</div>';

      IMPACT_MODULES.filter(m => impactScores[m.id] !== undefined).forEach(m => {
        const level = getImpactLevel(impactScores[m.id]);
        breakdown += `<div style="display:flex;justify-content:space-between;font-size:12px;padding:6px 0;border-bottom:1px solid var(--border)">
          <span>${m.icon} ${m.name}</span>
          <span style="font-weight:700;color:${level.color}">${level.label}</span>
        </div>`;
      });

      const unscreened = IMPACT_MODULES.filter(m => impactScores[m.id] === undefined);
      if(unscreened.length > 0){
        unscreened.forEach(m => {
          breakdown += `<div style="display:flex;justify-content:space-between;font-size:12px;padding:6px 0;border-bottom:1px solid var(--border);opacity:0.4">
            <span>${m.icon} ${m.name}</span>
            <span style="font-style:italic;color:var(--muted)">Not checked</span>
          </div>`;
        });
        breakdown += `<div style="font-size:11px;color:#d97706;margin-top:8px;padding:6px 10px;background:#fff8e1;border-radius:8px;">
          ⚠️ ${unscreened.length} health area${unscreened.length > 1 ? 's' : ''} not yet checked — your HWS may improve or change after a Full Check-up.
        </div>`;
      }

      breakdown += '</div>';
    }
    document.getElementById('modalHWSBreakdown').innerHTML = breakdown;

    // Last-assessed timestamp on the HWS modal — directly addresses the
    // staleness concern (impact data persists across sessions and can be
    // many days old). Amber if >7 days old.
    const hwsTsEl = document.getElementById('modalHWSTimestamp');
    if(hwsTsEl){
      const hwsDate = (typeof getLastHWSDate === 'function') ? getLastHWSDate() : null;
      if(hwsDate){
        const stale = (typeof isAssessmentStale === 'function') && isAssessmentStale(hwsDate);
        hwsTsEl.textContent = `Last assessed ${formatRelativeTime(hwsDate)}`;
        hwsTsEl.style.color = stale ? '#d97706' : 'var(--muted)';
      } else {
        hwsTsEl.textContent = '';
      }
    }

  } else {
    document.getElementById('modalHWSNum').textContent = '--';
    document.getElementById('modalHWSStatus').textContent = 'Not checked yet';
    document.getElementById('modalHWSStatus').style.color = '';
    document.getElementById('modalHWSSub').textContent = 'Complete a check-up to see your Health Wellness Score.';
    document.getElementById('modalHWSSub').style.color = '';
    document.getElementById('modalHWSBreakdown').innerHTML = '';
    const hwsTsEl = document.getElementById('modalHWSTimestamp');
    if(hwsTsEl) hwsTsEl.textContent = '';
  }
  openModal('hwsModal');
}

// ============================================================
// POST-ASSESSMENT RESEARCH PROMPT — Stage 2
// Shows once per calendar day regardless of how many tests are taken
// Shown only to signed-in users who agreed to take part in the research
// ============================================================
function renderPostAssessmentPrompt(){
  if(typeof isResearchParticipant !== 'function' || !isResearchParticipant()) return;
  if(Object.keys(disorderScores).length === 0) return;

  // ── DAILY GATE: show at most once per calendar day ──
  const todayKey = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
  const lastShown = localStorage.getItem('pause_post_assess_shown_date');
  if(lastShown === todayKey) return; // already shown today — skip silently

  let topId;

  if(assessMode === 'single' && typeof singleDisorderIdx !== 'undefined' && singleDisorderIdx >= 0 && DISORDERS[singleDisorderIdx]){
    topId = DISORDERS[singleDisorderIdx].id;
  } else {
    const ranked = Object.entries(disorderScores).sort((a,b) => {
      const da = DISORDERS.find(d => d.id === a[0]);
      const db = DISORDERS.find(d => d.id === b[0]);
      if(!da || !db) return 0;
      const normA = (a[1] - da.questions.length) / (da.maxScore - da.questions.length);
      const normB = (b[1] - db.questions.length) / (db.maxScore - db.questions.length);
      return normB - normA;
    });
    topId = ranked[0][0];
  }
  const topDisorder = DISORDERS.find(d => d.id === topId);
  if(!topDisorder) return;

  postAssessDisorderId = topId;

  const questionBank = {
    cyberchondria: [
      { q: 'How long have you been noticing this pattern of frequently searching for health information online?', opts: ['Less than 1 month','1–6 months','6–12 months','More than 1 year'] },
      { q: 'Does your health searching worsen after reading about a specific disease or symptom?', opts: ['Almost always','Often','Sometimes','Rarely','Never'] },
      { q: 'Have you ever sought a doctor\'s reassurance after an online health search?', opts: ['Yes, frequently','Yes, occasionally','Rarely','No, never'] }
    ],
    socialmedia: [
      { q: 'When during the day do you most commonly check social media?', opts: ['First thing in the morning (before getting up)','Throughout the day constantly','Mainly in the evenings','Late at night before sleep','Only at specific times I set'] },
      { q: 'When you see other people\'s posts, how do they tend to make you feel?', opts: ['Usually inspired or happy for them','Mixed — sometimes good, sometimes not','Often make me feel like I\'m missing out','Rarely affect my mood','No effect on my mood'] },
      { q: 'Have you ever consciously tried to spend less time on social media?', opts: ['Yes, and it worked well','Yes, but I kept going back','I\'ve thought about it but haven\'t tried','No, I don\'t feel the need to'] }
    ],
    shortform: [
      { q: 'What usually triggers you to open a short video app?', opts: ['Boredom','Stress or low mood','Habit — I open it automatically','To relax after work or study','Seeing others use it'] },
      { q: 'Do you find it difficult to stop watching short videos once you start?', opts: ['Almost always','Often','Sometimes','Rarely','Never'] },
      { q: 'Have you noticed short-form video watching affecting your sleep or focus?', opts: ['Yes, both significantly','Yes, mainly sleep','Yes, mainly focus','Only occasionally','Not really'] }
    ],
    gaming: [
      { q: 'What type of games do you primarily play?', opts: ['Mobile casual','Mobile MOBA / Battle Royale','PC / Console','Online multiplayer (MMORPG)','Multiple types'] },
      { q: 'How do you tend to feel when you are unable to play games for a day or two?', opts: ['Very unsettled or on edge','Somewhat restless','A little distracted','Completely fine'] },
      { q: 'Have you noticed gaming affecting your relationships, studies, or work in any way?', opts: ['Yes, significantly','Yes, to some extent','Only occasionally','Not really'] }
    ],
    ai: [
      { q: 'For which tasks do you primarily use AI assistants?', opts: ['Writing / communication','Learning / studying','Work / professional tasks','Creative tasks','Decision-making','Multiple equally'] },
      { q: 'How do you tend to feel when AI tools are unavailable and you need to complete a task?', opts: ['Very uncomfortable — I struggle to proceed','Somewhat unsettled','Mildly inconvenienced','Completely fine — I manage easily'] },
      { q: 'Do you feel your confidence in independent thinking has changed since you started using AI tools regularly?', opts: ['It has reduced significantly','It has reduced somewhat','No real change','It has actually improved'] }
    ],
    workaddiction: [
      { q: 'What best describes your primary work context?', opts: ['Student / academic','Healthcare / clinical','Corporate / office','Self-employed','Remote / freelance','Other'] },
      { q: 'Do you check work messages or emails outside of official work hours most days?', opts: ['Yes, constantly','Yes, frequently','Occasionally','Rarely / Never'] },
      { q: 'Have you noticed your work habits having any impact on your personal relationships or physical health?', opts: ['Yes, a significant impact','Yes, some impact','Only occasionally','Not that I\'ve noticed'] }
    ]
  };

  const qs = questionBank[topId];
  if(!qs) return;

  const title = document.getElementById('postAssessTitle');
  if(title) title.textContent = `${topDisorder.icon} ${topDisorder.name}: 3 Research Questions`;

  const container = document.getElementById('postAssessQuestions');
  if(!container) return;

  container.innerHTML = qs.map((item, qi) => `
    <div class="post-assess-q" style="margin-bottom:16px">
      <div style="font-size:13px;font-weight:600;color:var(--text);margin-bottom:8px;line-height:1.5">${qi+1}. ${item.q}</div>
      <div class="form-options" style="flex-wrap:wrap">
        ${item.opts.map(opt =>
          `<button class="form-option" data-value="${opt}"
            onclick="this.closest('.post-assess-q').querySelectorAll('.form-option').forEach(b=>b.classList.remove('selected'));this.classList.add('selected')"
          >${opt}</button>`
        ).join('')}
      </div>
    </div>`).join('');

  // Stamp today before opening so even a dismissal counts as "shown"
  localStorage.setItem('pause_post_assess_shown_date', todayKey);

  setTimeout(() => { if(isResearchParticipant()) openModal('postAssessmentModal'); }, 2000);
}

// C1 FIX: renderHomeDisorders() is defined ONLY in assessment.js (loads first).
// The duplicate here was removed because results.js loads after assessment.js,
// causing this version (which used startSingleAssessment instead of
// startSingleAssessmentWithCheck) to silently overwrite the correct one.

// ============================================================
// FEATURE3: Before/After comparison card
// ============================================================
function renderComparisonCard(){
  const el = document.getElementById('comparisonCard');
  if(!el) return;
  const history = safeJsonParse('pauseV2History', []);
  if(history.length < 2){ el.innerHTML=''; el.style.display='none'; return; }
  const latest = history[0], prev = history[1];
  if(!prev.disorder || !latest.disorder){ el.innerHTML=''; el.style.display='none'; return; }

  const rows = DISORDERS.filter(d=>latest.disorder[d.id]!==undefined && prev.disorder[d.id]!==undefined).map(d=>{
    const cur=latest.disorder[d.id], pre=prev.disorder[d.id];
    const curLevel=getLevel(d,cur), preLevel=getLevel(d,pre);
    const diff=cur-pre;
    const arrow=diff<0?'↓ Improved':diff>0?'↑ Increased':'→ No change';
    const arrowColor=diff<0?'#2ecc71':diff>0?'#ff6b35':'var(--muted)';
    return `<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
      <div style="display:flex;align-items:center;gap:8px">
        <span style="font-size:16px">${d.icon}</span>
        <span style="font-size:12px;font-weight:700;color:var(--text)">${d.name}</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <span style="font-size:11px;padding:2px 8px;border-radius:12px;background:${preLevel.bg};color:${preLevel.color}">${preLevel.label}</span>
        <span style="font-size:14px;color:${arrowColor}">→</span>
        <span style="font-size:11px;padding:2px 8px;border-radius:12px;background:${curLevel.bg};color:${curLevel.color}">${curLevel.label}</span>
        <span style="font-size:10px;font-weight:700;color:${arrowColor};min-width:75px;text-align:right">${arrow}</span>
      </div>
    </div>`;
  }).join('');

  if(!rows){ el.style.display='none'; return; }
  el.style.display='block';
  el.innerHTML=`
    <div class="section-label" style="margin-top:16px">📊 Since Your Last Check-Up</div>
    <div class="card">${rows}</div>`;
}

// ============================================================
// FEATURE4: Share a specific disorder card
// ============================================================
async function shareDisorderCard(disorderId){
  const d = DISORDERS.find(x=>x.id===disorderId);
  if(!d||disorderScores[d.id]===undefined) return;
  const score=disorderScores[d.id], level=getLevel(d,score);
  const shareText=`${d.icon} ${d.name}: ${level.label} (${score}/${d.maxScore})\n\nI checked my digital wellbeing with PAUSE App. Take the free ${d.scale} check-up:\nhttps://jaideeprao22.github.io/Pause-App/`;
  try{
    if(navigator.share) await navigator.share({title:`My ${d.name} Result`,text:shareText});
    else{ await navigator.clipboard.writeText(shareText); showToast('Result copied to clipboard — paste anywhere to share!'); }
  }catch(err){ if(err.name!=='AbortError') console.error('Share failed:',err); }
}

// ============================================================
// FEATURE6: Severity trajectory badge — check after each result
// ============================================================
function checkTrajectoryBadge(){
  const history = safeJsonParse('pauseV2History', []);
  if(history.length<2) return;
  const latest=history[0], prev=history[1];
  if(!latest.disorder||!prev.disorder) return;
  let improved=false;
  DISORDERS.forEach(d=>{
    const cur=latest.disorder[d.id], pre=prev.disorder[d.id];
    if(cur!==undefined&&pre!==undefined){
      const curLevel=getLevel(d,cur), preLevel=getLevel(d,pre);
      const sevOrder={minimal:0,'low risk':0,mild:1,moderate:2,severe:3}; // BUG1 FIX: quoted key
      if((sevOrder[curLevel.label.toLowerCase()]||0)<(sevOrder[preLevel.label.toLowerCase()]||0)) improved=true;
    }
  });
  if(improved){
    const badges=safeJsonParse('pause_trajectory_badges', []);
    badges.push({date:new Date().toISOString(),dws:latest.dws});
    localStorage.setItem('pause_trajectory_badges',JSON.stringify(badges));
    // Show celebration toast
    setTimeout(()=>showToast('🌟 Severity Improved! Check your badges.'),1500);
  }
}

// ============================================================
// FEATURE13: Disorder correlation insight card
// ============================================================
function renderCorrelationInsights(){
  const el=document.getElementById('correlationInsightsCard');
  if(!el) return;
  const insights = typeof getCorrelationInsights==='function' ? getCorrelationInsights() : [];
  if(!insights.length){ el.innerHTML=''; return; }
  el.innerHTML=`
    <div class="section-label" style="margin-top:16px">🔗 Connections We Noticed</div>
    ${insights.map(ins=>`
      <div class="card" style="display:flex;gap:12px;align-items:flex-start;margin-bottom:10px;border-left:3px solid var(--accent)">
        <div style="font-size:20px;flex-shrink:0">💡</div>
        <div style="font-size:13px;color:var(--text);line-height:1.6">${ins}</div>
      </div>`).join('')}`;
}

// showToast() is defined in state.js (loads first)
