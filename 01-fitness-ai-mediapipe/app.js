const canvas = document.getElementById('poseCanvas');
const ctx = canvas.getContext('2d');
const video = document.getElementById('webcam');
const btnReset = document.getElementById('btnReset');
const exerciseSelect = document.getElementById('exerciseSelect');
const exerciseTag = document.getElementById('exerciseTag');
const statusBadge = document.getElementById('statusBadge');
const angleValue = document.getElementById('angleValue');
const repValue = document.getElementById('repValue');
const feedbackBox = document.getElementById('feedbackBox');
const soundToggle = document.getElementById('soundToggle');

const VIS_THRESHOLD = 0.7;

let reps = 0;
let stage = null; // null -> 'up' -> 'down' -> 'up' (1 rep)
let smoothedAngle = null;
let lastRepTime = 0;
let poseLandmarker = null;
let audioCtx = null;

function speakRep(count) {
  if (!soundToggle.checked) return;

  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.12);
  } catch (_) {}

  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(String(count));
    utter.lang = 'id-ID';
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  }
}

function calcAngle(a, b, c) {
  const rad = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let deg = Math.abs((rad * 180) / Math.PI);
  if (deg > 180) deg = 360 - deg;
  return Math.round(deg);
}

// Latihan 1.2: fungsi sudut lutut (pinggul - lutut - pergelangan kaki)
function sudutLutut(lm, hipI = 24, knI = 26, anI = 28) {
  const pt = (i) => ({ x: lm[i].x * canvas.width, y: lm[i].y * canvas.height });
  return calcAngle(pt(hipI), pt(knI), pt(anI));
}

function evaluatePosture(angle) {
  const mode = exerciseSelect.value;

  if (mode === 'squat') {
    if (angle < 70) return { state: 'danger', text: 'Terlalu Dalam! Jaga lutut agar tidak cedera.' };
    if (angle <= 100) return { state: 'ok', text: 'Squat Ideal — Sudut lutut pas & posisi seimbang.' };
    return { state: 'warn', text: 'Turunkan Pinggul Lagi — Tekuk lutut hingga ≤ 100°.' };
  }

  // Latihan 1.1: batas ideal Push Up diubah dari <= 100 menjadi <= 90
  if (angle < 65) return { state: 'danger', text: 'Terlalu Rendah! Jaga bahu agar tidak cedera.' };
  if (angle <= 90) return { state: 'ok', text: 'Push Up Ideal — Sudut siku pas & tubuh tetap lurus.' };
  return { state: 'warn', text: 'Turunkan Dada Lagi — Tekuk siku mendekati 90°.' };
}

function updateUI(rawAngle) {
  // Latihan 1.1: bobot smoothing diubah menjadi 0.8 / 0.2
  smoothedAngle = smoothedAngle === null ? rawAngle : smoothedAngle * 0.8 + rawAngle * 0.2;
  const angle = Math.round(smoothedAngle);
  angleValue.textContent = `${angle}°`;

  const now = performance.now();
  const canCount = now - lastRepTime > 700;

  // Latihan 1.2: ambang state machine sesuai jenis latihan
  const isSquat = exerciseSelect.value === 'squat';
  const upThreshold = isSquat ? 160 : 145;
  const downThreshold = isSquat ? 100 : 95;

  if (angle >= upThreshold) {
    if (stage === 'down' && canCount) {
      reps += 1;
      lastRepTime = now;
      speakRep(reps);
    }
    stage = 'up';
  } else if (angle <= downThreshold && stage === 'up') {
    stage = 'down';
  }
  repValue.textContent = reps;

  const res = evaluatePosture(angle);
  feedbackBox.className = `feedback ${res.state}`;
  feedbackBox.textContent = res.text;
}

function isLandmarkVisible(p) {
  return (
    p &&
    (p.visibility ?? 0) >= VIS_THRESHOLD &&
    (p.presence ?? 1) >= VIS_THRESHOLD &&
    p.x >= 0.03 &&
    p.x <= 0.97 &&
    p.y >= 0.03 &&
    p.y <= 0.97
  );
}

function validateWebcamPose(lm) {
  const leftIdx = [11, 13, 15, 23, 25, 27];
  const rightIdx = [12, 14, 16, 24, 26, 28];
  const sumVis = (ids) => ids.reduce((s, i) => s + (lm[i]?.visibility ?? 0), 0);
  const side = sumVis(rightIdx) >= sumVis(leftIdx) ? rightIdx : leftIdx;
  const [shI, elI, wrI, hipI, knI, anI] = side;

  const pt = (idx) => ({ x: lm[idx].x * canvas.width, y: lm[idx].y * canvas.height });
  const shoulder = pt(shI);
  const elbow = pt(elI);
  const wrist = pt(wrI);
  const hip = pt(hipI);
  const ankle = pt(anI);

  // Validasi khusus mode Squat (posisi berdiri menghadap samping)
  if (exerciseSelect.value === 'squat') {
    if (![shI, hipI, knI, anI].every((i) => isLandmarkVisible(lm[i]))) {
      return {
        valid: false,
        reason: 'Bagian tubuh tidak terlihat lengkap — pastikan bahu hingga pergelangan kaki masuk kamera.'
      };
    }
    const verticalSpan = Math.abs(lm[anI].y - lm[shI].y);
    if (shoulder.y >= hip.y || hip.y >= ankle.y || verticalSpan < 0.3) {
      return {
        valid: false,
        reason: 'Posisi bukan squat valid — berdirilah menghadap samping dengan seluruh tubuh terlihat.'
      };
    }
    return { valid: true, angle: sudutLutut(lm, hipI, knI, anI) };
  }

  // Validasi default mode Push Up (posisi plank horizontal)
  if (![0, shI, elI, wrI, hipI, knI, anI].every((i) => isLandmarkVisible(lm[i]))) {
    return {
      valid: false,
      reason: 'Bagian tubuh tidak terlihat lengkap atau tertutup — pastikan seluruh badan masuk kamera.'
    };
  }

  const hipAngle = calcAngle(shoulder, hip, ankle);
  const bodyTiltDeg = (Math.atan2(Math.abs(shoulder.y - ankle.y), Math.abs(shoulder.x - ankle.x)) * 180) / Math.PI;
  const horizontalSpan = Math.abs(lm[shI].x - lm[anI].x);
  if (hipAngle < 145 || bodyTiltDeg > 40 || wrist.y <= shoulder.y || horizontalSpan < 0.25) {
    return {
      valid: false,
      reason: 'Posisi bukan push-up valid — terlihat seluruh badan dari samping (plank horizontal) dengan tangan di bawah bahu.'
    };
  }
  return { valid: true, angle: calcAngle(shoulder, elbow, wrist) };
}

function detectLoop() {
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  if (poseLandmarker && video.readyState >= 2) {
    const result = poseLandmarker.detectForVideo(video, performance.now());
    if (result.landmarks && result.landmarks[0]) {
      const lm = result.landmarks[0];
      const check = validateWebcamPose(lm);

      ctx.fillStyle = check.valid ? '#22c55e' : '#ef4444';
      for (const p of lm) {
        if ((p.visibility ?? 1) < 0.5) continue;
        ctx.beginPath();
        ctx.arc(p.x * canvas.width, p.y * canvas.height, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      if (check.valid) {
        statusBadge.textContent = 'Webcam Aktif • Postur Valid';
        updateUI(check.angle);
      } else {
        statusBadge.textContent = 'Webcam Aktif • Pose Tidak Valid';
        angleValue.textContent = '--°';
        feedbackBox.className = 'feedback danger';
        feedbackBox.textContent = check.reason;
      }
    } else {
      statusBadge.textContent = 'Webcam Aktif • Tubuh Tidak Terdeteksi';
      angleValue.textContent = '--°';
      feedbackBox.className = 'feedback warn';
      feedbackBox.textContent = 'Tidak ada tubuh terdeteksi di kamera.';
    }
  }
  requestAnimationFrame(detectLoop);
}

async function startWebcam() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    video.srcObject = stream;
    await video.play();

    const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs');
    const fileset = await vision.FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
    );
    poseLandmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
        delegate: 'GPU'
      },
      runningMode: 'VIDEO',
      numPoses: 1
    });

    statusBadge.textContent = 'Webcam Aktif • Siap Deteksi';
    detectLoop();
  } catch (err) {
    statusBadge.textContent = 'Webcam / MediaPipe Gagal';
    feedbackBox.className = 'feedback danger';
    feedbackBox.textContent = `Gagal mengakses webcam atau memuat MediaPipe (${err.message}). Pastikan izin kamera aktif & dijalankan via localhost/HTTPS.`;
  }
}

function resetCounter() {
  reps = 0;
  stage = null;
  smoothedAngle = null;
  lastRepTime = 0;
  repValue.textContent = '0';
  angleValue.textContent = '--°';
}

btnReset.addEventListener('click', resetCounter);

exerciseSelect.addEventListener('change', () => {
  resetCounter();
  exerciseTag.textContent =
    exerciseSelect.value === 'squat'
      ? 'Latihan: Squat (Sudut Lutut)'
      : 'Latihan: Push Up (Sudut Siku)';
});

startWebcam();