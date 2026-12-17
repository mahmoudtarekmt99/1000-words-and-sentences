/* Central tracking for 1000 Words — Supabase (anonymous student auth).
   No-op until config.js is filled, so the site keeps working offline/local. */
(function () {
  const cfg = window.TRACKING_CONFIG || {};
  const enabled = !!(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase);
  let client = null, user = null, timer = null, lastPayload = null, pollTimer = null, blockedNow = false;

  function statusEl() {
    let el = document.getElementById("syncStatus");
    if (!el) {
      el = document.createElement("p");
      el.id = "syncStatus";
      el.style.cssText = "text-align:center;font-weight:800;color:var(--muted,#666);margin:8px 0";
      const card = document.getElementById("reportCard");
      if (card) card.appendChild(el);
    }
    return el;
  }
  function setStatus(msg) { const el = statusEl(); if (el) el.textContent = msg; }

  async function init() {
    if (!enabled) { setStatus("التتبّع المركزي غير مفعّل بعد — تقدّمك محفوظ على هذا الجهاز."); return false; }
    if (client && user) return true;
    client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
    const { data } = await client.auth.getSession();
    if (data.session) { user = data.session.user; return true; }
    const { data: anon, error } = await client.auth.signInAnonymously();
    if (error) { setStatus("تعذّر الاتصال بخادم المتابعة — تقدّمك محفوظ على الجهاز."); return false; }
    user = anon.user;
    return true;
  }

  function studentId(profile) {
    if (!profile.centralId) {
      profile.centralId = (crypto.randomUUID ? crypto.randomUUID()
        : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0, v = c === "x" ? r : (r & 0x3 | 0x8);
            return v.toString(16);
          }));
    }
    return profile.centralId;
  }


  function overlay(id, html, bg) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("div");
      el.id = id;
      el.style.cssText = "position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:20px;background:" + bg;
      document.body.appendChild(el);
    }
    el.innerHTML = '<div dir="rtl" style="background:#fff;color:#17233b;max-width:520px;width:100%;border-radius:20px;padding:26px;text-align:center;font-family:system-ui,Tahoma,Arial,sans-serif;box-shadow:0 12px 40px #0004">' + html + "</div>";
    el.style.display = "flex";
    return el;
  }
  function hideOverlay(id) { const el = document.getElementById(id); if (el) el.style.display = "none"; }
  const escHtml = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

  async function checkTeacherActions(profile) {
    if (!profile || !(await init())) return;
    try {
      // Blocked if this profile OR any profile from this device/account is blocked
      // (so switching profile on the same device does not bypass the block).
      const { data: blockedRows } = await client.from("students")
        .select("id,name").eq("owner", user.id).eq("blocked", true).limit(1);
      if (blockedRows && blockedRows.length) {
        blockedNow = true;
        overlay("blockedOverlay",
          '<div style="font-size:52px">⛔</div><h2 style="margin:8px 0">تم إيقاف حسابك مؤقتًا</h2>' +
          '<p style="font-weight:700;line-height:1.9">يا ' + escHtml(profile.name) + '، أوقف مستر محمود استخدامك للموقع حاليًا.<br>تواصل مع مستر محمود لمعرفة السبب وإعادة التفعيل.</p>',
          "rgba(23,35,59,.92)");
        setStatus("⛔ حسابك موقوف — تواصل مع مستر محمود.");
        return;
      }
      blockedNow = false;
      hideOverlay("blockedOverlay");
      const { data: row } = await client.from("students")
        .select("warning_message,warning_at,warning_seen_at")
        .eq("id", studentId(profile)).maybeSingle();
      if (row && row.warning_message && row.warning_at &&
          (!row.warning_seen_at || new Date(row.warning_seen_at) < new Date(row.warning_at))) {
        const el = overlay("warningOverlay",
          '<div style="font-size:52px">⚠️</div><h2 style="margin:8px 0">رسالة من مستر محمود</h2>' +
          '<p style="font-weight:800;line-height:2;font-size:1.1rem">' + escHtml(row.warning_message) + "</p>" +
          '<button id="warningOk" style="font:inherit;font-weight:900;background:#2456d6;color:#fff;border:0;border-radius:12px;padding:12px 34px;cursor:pointer">فهمت ✅</button>',
          "rgba(23,35,59,.55)");
        el.querySelector("#warningOk").addEventListener("click", async () => {
          hideOverlay("warningOverlay");
          await client.from("students")
            .update({ warning_seen_at: new Date().toISOString() })
            .eq("id", studentId(profile));
        });
      }
      // Recording grade notification: newest unseen grade
      try {
        const { data: graded } = await client.from("recordings")
          .select("id,word,grade,grade_comment,graded_at,grade_seen_at")
          .eq("student_id", studentId(profile)).not("grade","is",null)
          .order("graded_at",{ascending:false}).limit(5);
        const unseen = (graded||[]).find(r => r.graded_at &&
          (!r.grade_seen_at || new Date(r.grade_seen_at) < new Date(r.graded_at)));
        if (unseen && !document.getElementById("gradeOverlay")) {
          const el = overlay("gradeOverlay",
            '<div style="font-size:52px">⭐</div><h2 style="margin:8px 0">قيّمك مستر محمود!</h2>' +
            '<p style="font-weight:800;line-height:2;font-size:1.15rem">تقييمك على تسجيل كلمة <span dir="ltr">' + escHtml(unseen.word) + '</span>:<br>' + escHtml(unseen.grade) + "</p>" +
            (unseen.grade_comment ? '<p style="font-weight:700;line-height:1.9">💬 ' + escHtml(unseen.grade_comment) + "</p>" : "") +
            '<button id="gradeOk" style="font:inherit;font-weight:900;background:#159a5c;color:#fff;border:0;border-radius:12px;padding:12px 34px;cursor:pointer">شكرًا يا مستر ❤️</button>',
            "rgba(23,35,59,.55)");
          el.querySelector("#gradeOk").addEventListener("click", async () => {
            hideOverlay("gradeOverlay");
            el.remove();
            await client.from("recordings")
              .update({ grade_seen_at: new Date().toISOString() }).eq("id", unseen.id);
          });
        }
      } catch (e) { /* grade columns may not exist yet */ }
    } catch (e) { /* columns may not exist yet before SQL migration; site keeps working */ }
  }

  async function syncNow(profile, stats) {
    if (!profile) return;
    lastPayload = { profile, stats };
    if (!(await init())) return;
    const q = profile.quizzes || {};
    let attempts = 0, correct = 0, questions = 0;
    Object.values(q).forEach(x => { attempts += x.attempts||0; correct += x.correct||0; questions += x.questions||0; });
    const row = {
      id: studentId(profile),
      owner: user.id,
      name: profile.name,
      class_name: profile.className,
      learned: profile.learned || [],
      words_count: stats ? stats.words : (profile.learned || []).length,
      completed_days: stats ? stats.completedDays : 0,
      current_day: profile.currentDay || 0,
      quizzes: q,
      quiz_attempts: attempts,
      quiz_avg: questions ? Math.round(correct / questions * 100) : null,
      last_activity: new Date(profile.lastActivity || Date.now()).toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = await client.from("students").upsert(row);
    if (!blockedNow) setStatus(error ? "تعذّرت المزامنة الآن — سيُحاول مجددًا." :
      "✅ تقدّمك يصل إلى مستر محمود تلقائيًا.");
    checkTeacherActions(profile);
    if (!pollTimer) pollTimer = setInterval(() => {
      if (lastPayload) checkTeacherActions(lastPayload.profile);
    }, 45000);
  }

  window.CentralTracking = {
    enabled,
    check: checkTeacherActions,
    sync(profile, stats) {
      clearTimeout(timer);
      timer = setTimeout(() => syncNow(profile, stats).catch(() => {}), 1200);
    },
    async uploadRecording(profile, word, blob) {
      if (!profile || !blob) return false;
      if (!(await init())) return false;
      await syncNow(profile, lastPayload && lastPayload.stats);
      const ext = (blob.type || "").includes("mp4") ? "m4a"
        : (blob.type || "").includes("ogg") ? "ogg" : "webm";
      const path = user.id + "/" + studentId(profile) + "/" + Date.now() + "-" +
        String(word.word).replace(/[^a-z0-9]+/gi, "-") + "." + ext;
      const up = await client.storage.from("recordings").upload(path, blob, {
        contentType: blob.type || "audio/webm", upsert: false
      });
      if (up.error) { setStatus("تم التسجيل على الجهاز، لكن تعذّر رفعه الآن."); return false; }
      const { error } = await client.from("recordings").insert({
        student_id: studentId(profile), owner: user.id,
        word: word.word, sentence: word.sentence, day: word.day,
        storage_path: path
      });
      setStatus(error ? "رُفع الصوت وتعذّر تسجيله في القائمة." :
        "✅ وصل تسجيلك إلى مستر محمود.");
      return !error;
    }
  };
})();
