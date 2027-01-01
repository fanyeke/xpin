'use strict';

const $ = selector => document.querySelector(selector);
const all = selector => document.querySelectorAll(selector);
const phone = $('#phone');
const sheet = $('#sheet');
const player = $('#player');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const themes = {paper:'素纸',oat:'燕麦',night:'夜墨'};
const names = [$('.brand').textContent,'Dear Echo','Purr Post'];
let brand = names[0];
let dayTheme = 'paper';
let selected = null;
let filter = 'all';
let listOffset = 0;
let reading = false;
const yesterday = new Date();
yesterday.setDate(yesterday.getDate()-1);
const issue = `${yesterday.getFullYear()}-${yesterday.getMonth()+1}-${yesterday.getDate()}`;
const icon = (name, cls = '') => `<svg aria-hidden="true" class="${cls}"><use href="#${name}"/></svg>`;
const labels = {recording:'录音中', paused:'已暂停', stopped:'已结束', idle:'未录音'};
const greetings = {recording:'慢慢说，我在听。', paused:'歇一会儿吧。', stopped:'下次再听你说。', idle:'今天，想聊点什么？'};
const decisions = {yes:'有用', no:'没用', mute:'少推这类'};
const mailDate = `${yesterday.getMonth()+1} 月 ${yesterday.getDate()} 日`;
const notes = [
  {
    tag:'家里的约定', stamp:'dumplings', time:'20:16', title:'周六，一起包饺子', seconds:6,
    preview:'临挂电话，妈妈又多说了一句。',
    quote:'周六早点回去，咱们一起包饺子吧。我想吃你做的白菜馅儿。',
    paragraphs:['昨晚跟妈妈通电话，聊到周六晚饭吃什么。你说想吃她包的白菜馅儿，她笑着说，这回可得两个人一起包。','临挂电话，妈妈又叮嘱了一句，周六早点回来，面要醒一会儿。'],
    checklist:['周六早点回家，和妈妈一起和面','晚饭一起包白菜馅儿的饺子'],
    prompt:'还有什么想带回家的？'
  },
  {
    tag:'约好的事', stamp:'plane', time:'14:02', title:'上午发出第一版', seconds:7,
    preview:'先给同事看一遍，下午再定稿。',
    quote:'我明天上午把第一版发给你。要是你觉得可以，咱们下午就定下来。',
    paragraphs:['昨天下午，你们讨论了新方案。最后商量好，今天上午先发出第一版，让同事有时间看一看。','下午能不能定稿，要看对方的反馈。还没确认的部分，可以等回复后再改。'],
    checklist:['上午把第一版发给同事','收到反馈后再确认定稿时间'],
    prompt:'记下还需要确认的地方。'
  },
  {
    tag:'一个小发现', stamp:'leaf', time:'16:28', title:'四点多，想出去走走', seconds:5,
    preview:'三天下午，你都提到了同一件小事。',
    quote:'这个点儿脑子有点转不动了，出去走两圈再回来吧。',
    paragraphs:['昨天四点半前，你说想出去走两圈。这几天的录音里，差不多到这个点，你总会提起下楼、散步，或是换个地方坐一坐。'],
    timeline:[['大前天 16:12','想下楼买杯咖啡，顺便走一走。'],['前天 16:43','聊完工作，提议去楼下透透气。'],['昨天 16:28','想先出去走两圈，回来再继续。']],
    prompt:'走一圈回来，你感觉怎么样？'
  },
  {
    tag:'小事一桩', stamp:'book', time:'18:05', title:'蓝色本子找到了', seconds:5,
    preview:'找了半天，原来就在窗台上。',
    quote:'那个蓝色的本子，原来一直放在窗台上啊。还好找到了。',
    paragraphs:['早上出门前，你翻了两遍背包，还把书桌上摞着的书都搬开了。到了傍晚，伸手去关窗，才发现那本蓝色的本子。','它就躺在窗帘后面。昨晚，你又在本子上写了两页。'],
    timeline:[['08:36','出门前在背包和书桌上找本子。'],['18:05','关窗的时候，在窗台上找到了。'],['22:12','合上本子，想明早再读一遍。']],
    prompt:'下回想把它放在哪里？'
  },
  {
    tag:'给今天的问题', stamp:'pen', time:'22:12', title:'昨晚写的那两页', seconds:5,
    preview:'睡前留给自己一个很小的问题。',
    quote:'要不明天早上起来，先把昨天写的这两页读一遍？',
    paragraphs:['昨晚十点多，你写完两页，准备合上本子。最后一段改了几次，还是拿不准该留下哪一句。','于是你给早晨的自己留了个问题，睡一觉再看，最想留下来的会是哪句？'],
    prompt:'把你想留下的那一句写在这里。'
  },
  {
    tag:'夜里的声音', stamp:'sky', time:'22:46', title:'雨停了，窗外有猫叫', seconds:6,
    preview:'昨天最后一段话，留给了楼下的小猫。',
    quote:'你听，雨停了。窗户一开，就能听见楼下那只小猫在叫。',
    paragraphs:['夜里十点四十六分，窗外的雨停了。你打开窗，叫身边的人也来听听楼下的动静。','昨晚的录音就停在这里。最后提到的，是那只熟悉的小猫。'],
    prompt:'那只猫常常来吗？'
  }
];
// RMS amplitudes of the six embedded examples, normalized per clip.
const waveform = [
  [83,89,98,59,91,78,73,59,69,36,70,10,9,58,91,92,99,27,68,64,98,61,73,49,64,69,13,25,98,49,74,43,82,98,51,88,71,71,73,37,86,51,86,39,9],
  [98,88,87,72,73,84,88,70,87,68,87,83,79,52,87,81,98,52,9,66,87,70,99,53,83,66,67,86,64,10,9,72,94,72,84,84,57,87,65,95,64,85,82,44,9],
  [82,73,60,91,88,96,74,43,97,90,87,78,77,57,84,63,78,61,99,89,66,9,9,15,68,53,66,74,73,89,91,72,33,80,89,63,93,33,92,87,80,68,75,22,9],
  [87,77,88,89,39,78,71,80,65,72,38,9,9,92,85,95,83,96,49,82,78,90,84,75,31,96,59,79,66,85,67,79,22,9,43,84,31,98,61,86,80,99,81,33,9],
  [95,84,75,96,95,80,74,86,71,76,62,91,61,60,65,69,57,9,9,10,68,90,77,74,76,78,50,92,55,88,80,50,99,87,82,90,96,57,93,79,56,88,56,16,9],
  [90,30,73,57,9,9,79,62,54,86,52,9,17,83,45,85,86,27,79,54,10,9,53,87,83,67,72,72,81,86,77,59,80,89,42,74,64,72,99,55,84,56,84,26,9],
];
const ids = notes.map((_, i) => i);
const feedback = new Map();
const opened = new Set();
const kept = new Set();
const done = new Set();
const replies = new Map();
const unread = () => ids.length - opened.size;
const filters = {all:'全部', new:'未拆', kept:'收藏', answered:'已反馈'};
let state, connection, mic, notification, background, vad, pending, uploaded;
let total, started, timer, pauseStart, lastPause;
let toastTimeout, undoTimeout, lastDecision, syncTimeout;
let panelStack = [];

// Only UI state changes here. The demo never requests hardware access or sends data.
function scenario(name) {
  const first = name === 'first';
  cancelSample();
  clearTimeout(syncTimeout);
  connection = first ? 'local' : name === 'offline' ? 'offline' : 'online';
  mic = notification = background = !first;
  pending = name === 'offline' ? 3 : 0;
  uploaded = first ? 0 : 26;
  total = first ? 0 : 8076000;
  vad = true;
  pauseStart = lastPause = null;
  state = first ? 'idle' : 'recording';
  started = performance.now();
  feedback.clear();
  opened.clear();
  kept.clear();
  done.clear();
  selected = null;
  filter = 'all';
  listOffset = 0;
  clearUndo();
  refresh();
  drawCompanion();
}

const calm = 'cubic-bezier(.25,.7,.25,1)';
function reveal(el, y = 14, duration = 460) {
  el.animate([reduce.matches ? {opacity:0} : {opacity:0, transform:`translateY(${y}px)`}, {opacity:1, transform:'none'}],
    {duration:reduce.matches ? 140 : duration, easing:calm});
}

function toast(text) {
  const box = $('#toast');
  clearTimeout(toastTimeout);
  box.textContent = text;
  box.hidden = false;
  box.animate([{opacity:0},{opacity:1}], {duration:150});
  toastTimeout = setTimeout(() => box.hidden = true, 2400);
}

// A single illustrative utterance. A confirmed segment and a completed upload are separate events.
// Keep the poses and their event order, stretching only the sample's animation clock.
const poseMs = 1350;
let frame = 0, nextPhase, sampleStart = null, sampleStored = false, restStart = null;
let rest = 0, previousRest = 0, previousPose = 0, pose = 0;
let motionEnabled = true;
const still = () => reduce.matches || !motionEnabled;
function cancelSample() {
  cancelAnimationFrame(frame);
  clearTimeout(nextPhase);
  sampleStart = restStart = null;
  sampleStored = false;
}
function drawCompanion(now = performance.now()) {
  cancelAnimationFrame(frame);
  clearTimeout(nextPhase);
  const awake = state === 'recording' || state === 'idle';
  const t = sampleStart === null ? 0 : Math.max(0,Math.min(6.4, (now-sampleStart)/poseMs));
  const target = awake ? 0 : 1;
  if (restStart !== null && !still()) {
    const p = Math.max(0,Math.min(1,(now-restStart)/460));
    rest = target+(previousRest-target)*(1-p)**3;
    if (p===1) restStart = null;
  } else {
    restStart = null;
    rest = target;
  }
  if (t>=4.14 && !sampleStored) {
    sampleStored = true;
    pending++;
    queueSync();
    refresh();
  }
  if (t===6.4) {
    sampleStart = null;
    sampleStored = false;
    $('#greeting').textContent=greetings[state];
  }
  pose=still() ? (sampleStored ? 5.16 : sampleStart!==null ? .60 : 0) : t;
  if (!awake && restStart!==null) pose=previousPose;
  if (!$('#home').hidden) companion.draw(pose,rest);
  if (sampleStart!==null && (still() || $('#home').hidden)) {
    nextPhase = setTimeout(drawCompanion, Math.ceil(poseMs*((sampleStored ? 6.4 : 4.14)-t)));
  } else if (sampleStart!==null || restStart!==null) {
    frame=requestAnimationFrame(drawCompanion);
  }
}
function listen() {
  if (state !== 'recording') return toast(state==='paused' ? '已暂停，麦克风已关闭' : '未在录音，麦克风已关闭');
  cancelSample();
  sampleStart = performance.now();
  $('#greeting').textContent = greetings.recording;
  drawCompanion();
}
reduce.addEventListener('change',()=>drawCompanion());

const pad = n => String(n).padStart(2,'0');
function tick() {
  const elapsed = state === 'recording' ? performance.now() - started : 0;
  const s = Math.floor((total + elapsed)/1000);
  $('#duration').textContent = `${pad(Math.floor(s/3600))}:${pad(Math.floor(s/60)%60)}:${pad(s%60)}`;
}

function refresh() {
  phone.dataset.state = state;
  const recording = state === 'recording';
  const paused = state === 'paused';
  const active = recording || paused;
  clearInterval(timer);
  tick();
  if (recording) timer = setInterval(tick,1000);
  $('#stateText').textContent = labels[state];
  $('#timeLabel').textContent = state === 'idle' && connection === 'local' ? '仅保存在手机' : '今日累计';
  $('#greeting').textContent = sampleStored ? '这一段已存到手机。' : greetings[state];
  $('#duo').setAttribute('aria-label',state==='recording' ? '演示倾听动作' : '查看录音状态');
  $('.sync svg use').setAttribute('href',connection==='online' && !pending ? '#synced' : '#cloud');
  $('#syncText').textContent = connection === 'local' ? '仅本机' : pending ? `${pending} 段待传` : connection === 'offline' ? '电脑离线' : '已同步';
  const action = recording ? '暂停录音' : paused ? '继续录音' : '开始录音';
  $('#toggle').innerHTML = icon(recording ? 'pause' : paused ? 'play' : 'mic') + action;
  $('#finish').hidden = !active;
  for (const control of all('#mini, #sealRecorder')) {
    control.innerHTML = `<i class="dot"></i>${labels[state]}${icon(recording ? 'pause' : 'play')}`;
    control.setAttribute('aria-label',`${labels[state]}，${action}`);
  }
  const local = connection === 'local';
  const offline = connection === 'offline';
  $('#mailbox').dataset.empty = local || offline || !unread();
  $('#mailTitle').textContent = local ? '连接电脑' : '昨日来信';
  $('#mailMeta').textContent = local ? '还未配对' : mailDate;
  $('#mailCount').textContent = local ? '录音先留在手机上' : offline ? '电脑离线，轻点重连' :
    unread() ? `${ids.length} 封来信 · ${unread()} 封未拆` : `${ids.length} 封来信都读过了`;
}

function queueSync() {
  clearTimeout(syncTimeout);
  if (connection !== 'online' || !pending) return;
  syncTimeout = setTimeout(() => {
    if (connection !== 'online') return;
    uploaded += pending;
    pending = 0;
    refresh();
    if (sheet.open && panelStack.at(-1) === 'sync') paintPanel();
  }, 3800);
}
function changeState(next) {
  const now = performance.now();
  if (state === 'recording') {
    total += now - started;
    if (!sampleStored && (!vad || (sampleStart!==null && now-sampleStart>=1000))) {
      pending++;
      queueSync();
    }
  }
  cancelSample();
  if (state === 'paused') lastPause = Math.round((now-pauseStart)/1000);
  if (next === 'paused') pauseStart = now;
  if (next === 'recording') started = now;
  state = next;
  refresh();
  previousRest = rest;
  previousPose = pose;
  restStart = now;
  if (next === 'recording') sampleStart = now;
  drawCompanion();
  reveal($('#greeting'), 5);
  reveal($('.status'), 4, 220);
}

function toggle() {
  if (!mic) return openPanel('microphone');
  changeState(state === 'recording' ? 'paused' : 'recording');
}

const action = (key,label,primary=true) => `<button class="action ${primary?'primary':'glass'}" data-do="${key}">${label}</button>`;
const line = (glyph,label,description,key,value='') => {
  const contents = `${icon(glyph)}<span>${label}${description?`<small>${description}</small>`:''}</span>${value?`<em>${value}</em>`:''}`;
  return key ? `<button class="line" data-do="${key}">${contents}${icon('right')}</button>` : `<div class="line">${contents}</div>`;
};
const option = (label,description,key,checked) => `<button class="line" role="switch" aria-checked="${checked}" data-do="${key}"><span>${label}<small>${description}</small></span><i class="switch"></i></button>`;
const connectionLabel = () => ({local:'未配对',offline:'电脑离线',online:'已连接'})[connection];
const micText = () => mic ? '已允许' : '未开启';
const screens = {
  demo: () => [brand,`<p>这是交互原型，不会访问麦克风或电脑。回听使用合成语音。</p>
    ${line('cats','演示倾听动作','录音时轻点小猫，也能看声纹变成笔记','sample')}
    ${line('mail','打开邮筒','挑一封信，轻点猫印或上滑揭开封口','replay')}
    <h3>试试英文名 · 同时更换首页和信纸邮戳</h3>
    <div class="nameChoices">${names.map((name,i)=>`<button data-do="name:${i}" aria-pressed="${name===brand}">${name}</button>`).join('')}</div>
    <h3>切换场景会重置示例进度</h3>
    ${line('mic','日常录音','已连接电脑，有 6 封示例来信','scenario:daily')}
    ${line('star','首次使用','尚未授权，也没有配对电脑','scenario:first')}
    ${line('cloud','电脑离线','录音继续保存在手机，3 段待传','scenario:offline')}`],
  stop: () => ['结束这次录音？',`<p>${connection === 'local' ? '录好的内容会留在手机上。' : '录好的内容会先保存在手机，连接电脑后再同步。'}结束后需要手动开始下一次录音。</p>${action('confirm-stop','结束并保存')}${action('close','取消',false)}`],
  settings: () => ['设置',`<h3>纸张与墨色</h3><div class="themes">${Object.entries(themes).map(([id,name]) => `<button data-do="theme:${id}" data-theme="${id}" aria-pressed="${id === phone.dataset.theme}">${icon('cats')}${name}</button>`).join('')}</div>
    ${option('双猫动效',reduce.matches?'系统已开启减少动态效果':'探头、侧耳和声纹变化','animation',motionEnabled && !reduce.matches)}
    ${line('screen','电脑与同步',null,'sync',connectionLabel())}
    ${line('mic','录音权限与后台运行',null,'permissions',micText())}
    ${option('只在说话时保存','跳过安静的片段，节省空间','vad',vad)}
    ${line('check','录音自查','查看中断记录和设备状态','check')}
    ${line('cats','演示场景','模拟录音，不会打开麦克风','demo')}`],
  microphone: () => ['允许使用麦克风？',`<p>开始录音需要麦克风权限。暂停后将停止收音，直到你点继续。</p><p>本次仅演示授权流程，不会访问真的麦克风。</p>${action('grant-start','模拟授权并开始录音')}${action('deny','暂时不用',false)}`],
  permissions: () => ['录音权限与后台运行',`
    ${mic ? line('mic','麦克风','录音时使用',null,'已允许') : line('mic','麦克风','允许后就可以录音','grant','未开启')}
    ${option('常驻通知','在通知栏显示录音状态和暂停入口','notification',notification)}
    ${line('power','后台运行指引','减少锁屏后的录音中断','guide',background?'已完成':'待设置')}
    <p>这些操作只用于演示，不会更改手机系统设置。</p>`],
  guide: () => ['后台运行指引',`<p>在安卓系统设置中打开「应用」里的 ${brand}，进入「应用耗电量」，选择「允许后台使用」。如果系统提供「不受限制」，可以一并开启。</p><p>不同品牌的菜单位置会有差异。允许后台运行可能增加耗电量。</p>${option('已允许后台运行','标记此步骤的完成情况','background',background)}`],
  check: () => ['录音自查',`
    ${line('mic','麦克风',null,null,micText())}
    ${line('power','手机电量',null,null,'78%')}
    ${line('settings','常驻通知与后台运行',null,'permissions',notification && background ? '已设置':'待设置')}
    <h3>最近的中断</h3><p>${state === 'paused'?'手动暂停中，点击继续录音即可恢复。':lastPause !== null ? `手动暂停了 ${lastPause} 秒。`:'今天没有录音中断。'}</p>
    ${action('recheck','重新检查')}`],
  sync: () => ['电脑与同步',`
    ${line('screen',connection === 'local'?'还没有连接电脑':'家里的电脑',null,null,connectionLabel())}
    ${line('cloud','今日录音',`已同步 ${uploaded} 段`,null,`待传 ${pending} 段`)}
    ${line('power','手机电量',null,'check','78%')}
    <p>${connection === 'local' ? '现在也能录音。片段暂存在本机，配对后再传到电脑。' : connection === 'offline' ? '电脑暂时连不上，录音会继续保存在手机。可以模拟重连，体验补传。':'原音只在手机与已配对的电脑之间同步。电脑确认收到后，手机保留 24 小时。'}</p>
    ${connection === 'local' ? action('pair','配对电脑') : action('reconcile',connection === 'offline'?'模拟重连并同步':'立即核对')+action('unpair','解除配对',false)}`],
  unpair: () => ['解除配对？',`<p>停止上传后仍可在手机上录音。已同步的内容留在电脑上，重新配对后可以再看回顾。</p>${action('confirm-unpair','解除配对')}${action('close','取消',false)}`],
  pair: () => ['配对电脑',`<form id="pairForm" novalidate><p>正式使用时，打开家里电脑上的配对页，输入地址和六位配对码。</p>
    <label>电脑地址<input type="url" id="address" value="http://192.168.1.23:8790" autocomplete="off" required></label>
    <label>配对码<input type="text" id="code" inputmode="numeric" placeholder="演示码 123456" maxlength="6" autocomplete="off" required></label>
    <p>只需输入演示码 123456，不会发起网络请求。</p><button type="submit" class="action primary">完成配对</button></form>`]
};

function openPanel(name) {
  if (!sheet.open) panelStack = [];
  panelStack.push(name);
  paintPanel();
  if (!sheet.open) sheet.showModal();
  $('.panel').scrollTop = 0;
  reveal($('.panel'), panelStack.length > 1 ? 12 : 56, 455);
}
function paintPanel() {
  const [title, body] = screens[panelStack.at(-1)]();
  $('#sheetTitle').textContent = title;
  $('#body').innerHTML = body;
  $('#sheetHint').hidden = true;
  $('[data-do=up]').hidden = panelStack.length < 2;
  if (sheet.open) $('[data-do=close]').focus({preventScroll:true});
}
function hint(text) {
  const el = $('#sheetHint');
  el.hidden = false;
  el.textContent = text;
  el.scrollIntoView({block:'nearest'});
}
function closePanel() {
  if (sheet.dataset.closing) return;
  sheet.dataset.closing = 'true';
  const frames = reduce.matches ? [{opacity:1},{opacity:0}] : [{opacity:1,transform:'none'},{opacity:0,transform:'translateY(44px)'}];
  const exit = $('.panel').animate(frames, {duration:reduce.matches ? 120 : 195,easing:'cubic-bezier(.4,0,.85,.55)'});
  sheet.animate([{opacity:1},{opacity:0}],{duration:195,easing:'ease-in'});
  exit.onfinish = () => {
    delete sheet.dataset.closing;
    sheet.close();
  };
}
function up() {
  if (panelStack.length < 2) return closePanel();
  const from = panelStack.pop();
  paintPanel();
  $(`#body [data-do="${from}"]`)?.focus({preventScroll:true});
}
sheet.addEventListener('cancel', e => { e.preventDefault(); up(); });
sheet.addEventListener('click', e => { if (e.target === sheet) closePanel(); });
sheet.addEventListener('submit', e => {
  e.preventDefault();
  const address = $('#address');
  const code = $('#code');
  const validURL = address.validity.valid && /^https?:\/\//i.test(address.value);
  const field = !validURL ? address : code.value !== '123456' ? code : null;
  for (const input of [address,code]) input.setAttribute('aria-invalid',input === field);
  if (field) {
    field.focus();
    return hint(!validURL ? '请填写完整的 http 或 https 地址。' : '配对码不对，请输入六位演示码 123456。');
  }
  connection = 'online';
  queueSync();
  closePanel();
  refresh();
  toast('配对成功，可以查看昨日来信了');
});

// Reading, feedback and private annotations have independent lifetimes.
const reviewKey = 'xpin.cats.demo.mail';
function saveReview() {
  try {
    localStorage.setItem(reviewKey, JSON.stringify({issue,selected,opened:[...opened],kept:[...kept],
      done:[...done],replies:[...replies],feedback:[...feedback]}));
    return true;
  } catch (error) {
    if (!['SecurityError','QuotaExceededError'].includes(error.name)) throw error;
    return false;
  }
}
function restoreReview() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(reviewKey));
  } catch (error) {
    if (error.name === 'SecurityError' || error instanceof SyntaxError) return;
    throw error;
  }
  if (saved?.issue !== issue) return;
  for (const id of saved.opened) if (ids.includes(id)) opened.add(id);
  for (const id of saved.kept) if (ids.includes(id)) kept.add(id);
  for (const item of saved.done) done.add(item);
  for (const [id,text] of saved.replies) replies.set(id,text);
  for (const [id,key] of saved.feedback) if (Object.hasOwn(decisions,key)) feedback.set(id,key);
  selected = opened.has(saved.selected) ? saved.selected : null;
  refresh();
}
function stamp(item) {
  return `<span class="stamp" aria-hidden="true">${icon(item.stamp)}<svg class="cancelMark" viewBox="0 0 50 23"><path d="M1 4q6-5 15 0t16 0 16 0M1 11q6-5 15 0t16 0 16 0M1 18q6-5 15 0t16 0 16 0"/></svg></span>`;
}
function postmark() {
  return `<svg class="postmark" viewBox="0 0 86 86" role="img" aria-label="${brand} 双猫邮戳">
    <circle cx="43" cy="43" r="40"/><circle cx="43" cy="43" r="36.5" stroke-width=".75"/>
    <path id="postArc" d="M12 47a31 31 0 0 1 62 0" stroke="none"/>
    <text text-anchor="middle"><textPath href="#postArc" startOffset="50%">${brand}</textPath></text>
    <use href="#cats" x="23" y="25" width="40" height="40"/>
    <use href="#star" x="39" y="65" width="8" height="8"/>
    <path d="M17 49q3 12 16 18m20 0q13-6 16-18" stroke-width="1.2"/>
  </svg>`;
}
function cover(id) {
  const item = notes[id];
  const label = `${opened.has(id)?'已读':'未拆'}，${item.tag}，${item.time}，${item.title}，${item.preview}${kept.has(id)?'已收藏':''}`;
  return `<button class="cover" data-do="letter:${id}" aria-label="${label}" data-opened="${opened.has(id)}" ${opened.has(id)?'':'aria-haspopup="dialog"'}>
    ${stamp(item)}<span class="label"><span class="unread">${opened.has(id)?'已读':'未拆'}</span>${item.tag}<time>${item.time}</time>${kept.has(id)?icon('bookmark'):''}</span>
    <strong>${item.title}</strong><span class="excerpt">${item.preview}</span></button>`;
}
function drawMail() {
  const visible = ids.filter(id => filter==='all' || (filter==='new' && !opened.has(id)) ||
    (filter==='kept' && kept.has(id)) || (filter==='answered' && feedback.has(id)));
  $('#count').textContent = `${mailDate} · ${unread() ? `${unread()} 封未拆` : '全部已读'}`;
  $('#filters').innerHTML = Object.entries(filters).map(([key,label])=>
    `<button data-do="filter:${key}" aria-pressed="${filter===key}">${label}</button>`).join('');
  const empty = {new:'昨天的信都已拆开。',kept:'轻点信纸右上角的书签，就能在这里找到它。',answered:'还没有给来信留下反馈。'};
  $('#contents').innerHTML = visible.map(cover).join('') || `<div class="empty">${icon('cats')}<p>${empty[filter]}</p><button class="glass" data-do="filter:all">查看全部</button></div>`;
  $('#contents').scrollTop = listOffset;
}
// Carry the illustration from the home button, then hand its stack to the real covers.
const delivery = $('#delivery');
function endDelivery() {
  for (const animation of delivery.getAnimations({subtree:true})) {
    animation.onfinish = null;
    animation.cancel();
  }
  delivery.hidden = true;
  delivery.inert = false;
  delivery.replaceChildren();
  $('#home').inert = false;
}
function showInbox() {
  if (connection === 'local') return openPanel('pair');
  if (connection === 'offline') return openPanel('sync');
  $('#toast').hidden = true;
  if (reduce.matches) return enterInbox();
  const source = $('#mailbox .boxArt');
  const start = source.getBoundingClientRect();
  const art = source.cloneNode(true);
  delivery.replaceChildren(art);
  delivery.hidden = false;
  $('#home').inert = true;
  delivery.focus({preventScroll:true});
  const end = art.getBoundingClientRect();
  const dx = start.left-end.left+(start.width-end.width)/2;
  const dy = start.top-end.top+(start.height-end.height)/2;
  const lift = {duration:570,easing:'cubic-bezier(.35,0,.18,1)'};
  delivery.animate([{backgroundColor:'transparent'},{backgroundColor:'var(--page)'}],lift);
  art.animate([{transform:`translate(${dx}px,${dy}px) scale(${start.width/end.width})`},{transform:'none'}],lift);
  const move = (selector,frames,delay,duration) => art.querySelector(selector).animate(frames,
    {delay,duration,easing:'cubic-bezier(.36,0,.21,1)',fill:'forwards'});
  move('.door',[
    {transform:'scaleY(1) skewX(0deg)'},
    {transform:'scaleY(.09) skewX(30deg)',offset:.53},
    {transform:'scaleY(-.49) skewX(34deg)',offset:.86},
    {transform:'scaleY(-.43) skewX(34deg)'}
  ],465,620);
  move('.frontDoor',[{opacity:1},{opacity:0}],685,105);
  if (unread()) move('.flag',[{transform:'rotate(0deg)'},{transform:'rotate(90deg)'}],700,560);
  const mail = move('.outgoing',[
    {transform:'translate(0,0) rotate(0deg) scale(1)'},
    {transform:'translate(-14px,1px) rotate(-10deg) scale(1.12)',offset:.43},
    {transform:'translate(-18px,-33px) rotate(-7deg) scale(1.54)'}
  ],880,630);
  mail.onfinish = () => enterInbox(art.querySelector('.outgoing').getBoundingClientRect());
}
function skipDelivery() {
  endDelivery();
  enterInbox();
}
delivery.addEventListener('click',skipDelivery);
reduce.addEventListener('change',()=>{
  if (reduce.matches && !delivery.hidden && !delivery.inert) skipDelivery();
});
function enterInbox(slot) {
  $('#home').hidden = true;
  $('#inbox').hidden = false;
  phone.dataset.view = 'inbox';
  drawMail();
  if (selected !== null && !listOffset) $(`[data-do="letter:${selected}"]`)?.scrollIntoView({block:'nearest'});
  $('#return').focus({preventScroll:true});
  reveal($('#mailHead'), 8);
  if (!slot) return reveal($('#contents'));
  delivery.inert = true;
  const fade = delivery.animate([{opacity:1},{opacity:0}],{duration:365,easing:calm});
  fade.onfinish = endDelivery;
  const bounds = $('#contents').getBoundingClientRect();
  let delay = 0;
  for (const el of all('.cover')) {
    const rect = el.getBoundingClientRect();
    if (rect.top >= bounds.bottom) break;
    if (rect.bottom <= bounds.top) continue;
    const x = slot.left+slot.width/2-rect.left-rect.width/2;
    const y = slot.top+slot.height/2-rect.top-rect.height/2;
    el.animate([
      {opacity:0,transform:`translate(${x}px,${y}px) rotate(-7deg) scale(${slot.width/rect.width})`},
      {opacity:1,transform:`translate(${x*.15}px,${y*.1}px) rotate(-2deg) scale(.9)`,offset:.72},
      {opacity:1,transform:'none'}],{duration:630,delay,easing:'cubic-bezier(.22,.25,.18,1)',fill:'backwards'});
    delay += 60;
  }
}
function back() {
  if (reading) {
    stopAudio();
    clearUndo();
    reading = false;
    phone.dataset.view = 'inbox';
    $('#mailHead').hidden = false;
    $('#keep').hidden = true;
    $('#return span').textContent = '录音';
    drawMail();
    const source = $(`[data-do="letter:${selected}"]`);
    (source || $(`#filters [aria-pressed=true]`)).focus({preventScroll:true});
    reveal($('#contents'),-10,330);
    return;
  }
  if (!delivery.hidden) endDelivery();
  listOffset = $('#contents').scrollTop;
  $('#inbox').hidden = true;
  $('#home').hidden = false;
  phone.dataset.view = 'home';
  refresh();
  drawCompanion();
  $('#mailbox').focus({preventScroll:true});
  reveal($('#mailbox'),-10,390);
}

// Turning the chosen envelope over reveals its flap. Only a completed opening counts as read.
const ritual = $('#ritual');
const envelope = $('#unseal');
const lid = $('.lid');
const insert = $('.insert');
let pendingLetter = null, hold = null, suppressTap = false;
function pickLetter(button,id) {
  listOffset = $('#contents').scrollTop;
  if (opened.has(id)) return readLetter(id);
  pendingLetter = id;
  suppressTap = false;
  const start = button.getBoundingClientRect();
  $('.insert span').textContent = notes[id].title;
  ritual.dataset.step = 'turning';
  ritual.showModal();
  const end = envelope.getBoundingClientRect();
  const timing = {duration:reduce.matches ? 140 : 710,easing:'cubic-bezier(.32,0,.22,1)'};
  $('.veil').animate([{opacity:0},{opacity:1}],timing);
  const front = button.cloneNode(true);
  front.removeAttribute('data-do');
  front.inert = true;
  front.classList.add('turning');
  front.style.height = `${button.offsetHeight}px`;
  $('#floatMail').append(front);
  const dy = start.top+start.height/2-end.top-end.height/2;
  const dx = start.left+start.width/2-end.left-end.width/2;
  front.animate(reduce.matches ? [{opacity:1},{opacity:0}] : [
    {transform:`translate(${dx}px,${dy}px) scale(${start.width/button.offsetWidth}) rotateX(0deg)`},
    {transform:'translateY(0) rotateX(-90deg)',offset:.57},
    {transform:'rotateX(-180deg)'}],timing);
  const turn = envelope.animate(reduce.matches ? [{opacity:0},{opacity:1}] : [
    {transform:'rotateX(180deg)'},{transform:'rotateX(90deg)',offset:.57},{transform:'rotateX(0deg)'}],timing);
  turn.onfinish = () => {
    front.remove();
    ritual.dataset.step = 'ready';
  };
}
function resetMail() {
  hold = pendingLetter = null;
  for (const animation of ritual.getAnimations({subtree:true})) {
    animation.onfinish = null;
    animation.cancel();
  }
  $('.turning')?.remove();
  lid.style.transform = '';
  ritual.close();
}
function liftFlap(open) {
  ritual.dataset.step = open ? 'opening' : 'restoring';
  const angle = open ? 'rotateX(180deg)' : 'rotateX(0deg)';
  const flap = lid.animate([{transform:lid.style.transform || 'rotateX(0deg)'},{transform:angle}],
    {duration:reduce.matches ? 0 : open ? 455 : 290, easing:calm,fill:'forwards'});
  flap.onfinish = () => {
    if (!open) {
      lid.style.transform = '';
      flap.cancel();
      ritual.dataset.step = 'ready';
      return;
    }
    const timing = {duration:reduce.matches ? 140 : 570, easing:calm,fill:'forwards'};
    if (!reduce.matches) insert.animate([{transform:'none'},{transform:'translateY(-85%)'}],timing);
    const exit = $('#floatMail').animate(reduce.matches ? [{opacity:1},{opacity:0}] : [
      {transform:'none',opacity:1},{transform:'translateY(22%)',opacity:1,offset:.68},{transform:'translateY(33%)',opacity:0}],timing);
    exit.onfinish = () => {
      const id = pendingLetter;
      resetMail();
      readLetter(id);
    };
  };
}
envelope.addEventListener('pointerdown', e=>{
  if (ritual.dataset.step!=='ready' || !e.isPrimary || e.button!==0) return;
  suppressTap = false;
  hold = {id:e.pointerId, y:e.clientY, distance:lid.offsetHeight};
  envelope.setPointerCapture(e.pointerId);
});
function trackFlap(e) {
  if (!hold || hold.id!==e.pointerId) return;
  const dy = hold.y-e.clientY;
  if (Math.abs(dy)>5) suppressTap = true;
  const progress = Math.max(0,Math.min(1,dy/hold.distance));
  if (!reduce.matches) lid.style.transform = `rotateX(${Math.acos(1-progress)*180/Math.PI}deg)`;
  return progress;
}
envelope.addEventListener('pointermove',trackFlap);
for (const event of ['pointerup','pointercancel','lostpointercapture']) {
  envelope.addEventListener(event,e=>{
    if (!hold || hold.id!==e.pointerId) return;
    const progress = trackFlap(e);
    hold = null;
    if (suppressTap) liftFlap(event==='pointerup' && progress>=.46);
    else lid.style.transform = '';
  });
}
envelope.addEventListener('click',e=>{
  if (ritual.dataset.step==='ready' && !(e.detail && suppressTap)) liftFlap(true);
});
ritual.addEventListener('cancel',e=>{e.preventDefault(); resetMail();});
$('#putBack').addEventListener('click',resetMail);
$('.veil').addEventListener('click',resetMail);

function readLetter(id) {
  reading = true;
  selected = id;
  opened.add(id);
  saveReview();
  phone.dataset.view = 'letter';
  $('#mailHead').hidden = true;
  $('#return span').textContent = '信箱';
  $('#keep').hidden = false;
  updateBookmark();
  const item = notes[id];
  const bars = waveform[id].map(n=>`<i style="height:${n}%"></i>`).join('');
  const tasks = item.checklist ? `<section class="promises"><h3>说好的事</h3>${item.checklist.map((text,i)=>
    `<label><input type="checkbox" data-task="${id}-${i}" ${done.has(`${id}-${i}`)?'checked':''}><span>${text}</span></label>`).join('')}</section>` : '';
  const timeline = item.timeline ? `<section class="timeline"><h3>那些时候</h3>${item.timeline.map(([time,text])=>
    `<p><time>${time}</time>${text}</p>`).join('')}</section>` : '';
  $('#contents').innerHTML = `<article class="note" data-id="${id}">
    <header>${stamp(item)}${postmark()}<span class="label">${item.tag}</span><time>${mailDate}　${item.time}</time></header>
    <h2>${item.title}</h2>
    <div class="story">${item.paragraphs.map(p=>`<p>${p}</p>`).join('')}</div>
    ${tasks}${timeline}
    <div class="source"><div class="sourceLabel"><h3>当时的声音</h3><span>${item.time} · 合成示例</span></div>
      <blockquote>“${item.quote}”</blockquote>
      <div class="playback"><button class="circle" data-do="play" aria-label="播放示例语音">${icon('play')}</button>
      <div class="scrub"><div class="bars" aria-hidden="true">${bars}</div><div class="bars elapsed" aria-hidden="true">${bars}</div><input type="range" aria-label="回听进度" min="0" max="${item.seconds}" step="0.01" value="0"></div><time>0:${pad(item.seconds)}</time></div>
    </div>
    <div class="postscript"><label for="reply">给自己留一句</label><small id="stored">仅存本机 · 当日演示</small>
      <textarea id="reply" rows="2" maxlength="500" placeholder="${item.prompt}"></textarea></div>
    <div class="signOff">昨天的你</div>
  </article>
  <div class="decisions">${Object.entries(decisions).map(([key,text])=>`<button data-do="vote:${key}">${text}</button>`).join('')}</div>
  <button class="toMail" data-do="back">${icon('mail')}回到信箱</button>`;
  $('#reply').value = replies.get(id) || '';
  updateVotes();
  $('#contents').scrollTop = 0;
  $('#return').focus({preventScroll:true});
  reveal($('.note'), 38, 540);
}
function updateBookmark() {
  const active = kept.has(selected);
  $('#keep').setAttribute('aria-pressed',active);
  $('#keep').setAttribute('aria-label',active ? '取消收藏' : '收藏这封信');
}
function toggleItem(set,key) {
  if (set.has(key)) set.delete(key);
  else set.add(key);
  if (!saveReview()) toast('当前浏览器仅能临时记住这次操作');
}
$('#contents').addEventListener('change', e=>{
  if (e.target.dataset.task) toggleItem(done,e.target.dataset.task);
});
$('#contents').addEventListener('input', e=>{
  if (e.target.id!=='reply') return;
  if (e.target.value) replies.set(selected,e.target.value);
  else replies.delete(selected);
  $('#stored').textContent = saveReview() ? '本机已保存 · 当日演示' : '无法保存，仅本次可见';
});
let audioNote = null;
function updatePlayer() {
  if (!audioNote) return;
  const play = audioNote.querySelector('[data-do=play]');
  const playing = !player.paused;
  play.setAttribute('aria-label',playing ? '暂停回听' : '播放示例语音');
  play.innerHTML = icon(playing ? 'pause':'play');
}
function progress() {
  if (!audioNote) return;
  const slider = audioNote.querySelector('input');
  if (Number.isFinite(player.duration)) slider.max = player.duration;
  slider.value = player.currentTime;
  slider.parentElement.style.setProperty('--progress',`${100 * slider.valueAsNumber / Number(slider.max)}%`);
  audioNote.querySelector('.playback time').textContent = `0:${pad(Math.max(0,Math.round(Number(slider.max)-player.currentTime)))}`;
}
function stopAudio() {
  if (!audioNote) return;
  player.pause();
  player.currentTime = 0;
  progress();
  updatePlayer();
  audioNote = null;
}
function selectAudio(note) {
  if (note === audioNote) return;
  stopAudio();
  audioNote = note;
  player.src = `audio/${note.dataset.id}.mp3`;
}
player.addEventListener('timeupdate',progress);
player.addEventListener('loadedmetadata',progress);
player.addEventListener('play',updatePlayer);
player.addEventListener('pause',updatePlayer);
player.addEventListener('ended',stopAudio);
$('#contents').addEventListener('input', e => {
  if (e.target.type !== 'range') return;
  const time = e.target.valueAsNumber;
  selectAudio(e.target.closest('.note'));
  player.currentTime = time;
});

function clearUndo() {
  clearTimeout(undoTimeout);
  lastDecision = null;
  $('#undo').hidden = true;
}
function updateVotes() {
  for (const button of all('.decisions button')) {
    button.setAttribute('aria-pressed',button.dataset.do === `vote:${feedback.get(selected)}`);
  }
}
function decide(key) {
  if (feedback.get(selected)===key) return;
  lastDecision = {prev:feedback.get(selected),key};
  feedback.set(selected,key);
  updateVotes();
  saveReview();
  $('#undo span').textContent = `已记下 · ${decisions[key]}`;
  $('#undo').hidden = false;
  clearTimeout(undoTimeout);
  undoTimeout = setTimeout(clearUndo,5000);
}
function undo() {
  if (!lastDecision) return;
  const {prev,key} = lastDecision;
  if (prev) feedback.set(selected,prev);
  else feedback.delete(selected);
  saveReview();
  updateVotes();
  clearUndo();
  $(`[data-do="vote:${key}"]`).focus({preventScroll:true});
}

function chooseTheme(id) {
  phone.dataset.theme = id;
  if (id !== 'night') dayTheme=id;
  const night=id === 'night';
  $('#light').setAttribute('aria-label',night ? '切换到白天' : '切换到夜晚');
  $('#light').innerHTML = icon(night?'sun':'moon');
  document.querySelector('meta[name=theme-color]').content=getComputedStyle(phone).getPropertyValue('--page').trim();
  all('.themes button').forEach(button => button.setAttribute('aria-pressed',button.dataset.do === `theme:${id}`));
  companion.colors();
  drawCompanion();
}
function reconcile(button) {
  clearTimeout(syncTimeout);
  button.disabled = true;
  button.textContent = '正在核对…';
  // A short simulated sync is independent of the visible panel.
  const count = pending;
  const version = scenarioVersion;
  setTimeout(() => {
    if (version !== scenarioVersion || connection === 'local') return;
    connection = 'online';
    const synced = Math.min(count,pending);
    uploaded += synced;
    pending -= synced;
    refresh();
    if (sheet.open && panelStack.at(-1) === 'sync') {
      paintPanel();
      hint(synced ? `已补传 ${synced} 段` : '核对完成，录音已同步');
    }
  },650);
}
let scenarioVersion = 0;
phone.addEventListener('click', e => {
  const button = e.target.closest('[data-do]');
  if (!button || sheet.dataset.closing) return;
  const [key,value] = button.dataset.do.split(':');
  if (Object.hasOwn(screens,key)) return openPanel(key);
  switch (key) {
    case 'back': return back();
    case 'inbox': return showInbox();
    case 'toggle': return toggle();
    case 'close': return closePanel();
    case 'up': return up();
    case 'theme': return chooseTheme(value);
    case 'name':
      brand = names[Number(value)];
      document.title = brand;
      $('.brand').textContent = brand;
      return closePanel();
    case 'light': return chooseTheme(phone.dataset.theme==='night'?dayTheme:'night');
    case 'listen': return listen();
    case 'animation':
      if (reduce.matches) return hint('请先关闭系统的减少动态效果。');
      motionEnabled = !motionEnabled;
      drawCompanion();
      break;
    case 'sample':
      sheet.addEventListener('close',()=>state==='recording' ? listen() : toggle(),{once:true});
      return closePanel();
    case 'replay':
      if (connection !== 'online') return openPanel('sync');
      sheet.addEventListener('close',showInbox,{once:true});
      return closePanel();
    case 'letter': return pickLetter(button,Number(value));
    case 'keep':
      toggleItem(kept,selected);
      return updateBookmark();
    case 'scenario':
      scenarioVersion++;
      closePanel();
      scenario(value);
      saveReview();
      if(value==='daily') listen();
      return toast('已切换演示场景');
    case 'confirm-stop':
      closePanel();
      changeState('stopped');
      sheet.addEventListener('close', () => $('#toggle').focus({preventScroll:true}), {once:true});
      return toast('本次录音已保存在手机');
    case 'grant-start':
      mic = true;
      closePanel();
      return toggle();
    case 'deny':
      closePanel();
      return toast('未开启麦克风，点开始可重新授权');
    case 'notification': notification = !notification; break;
    case 'background': background = !background; break;
    case 'vad': vad = !vad; break;
    case 'grant': mic = true; paintPanel(); return hint('已模拟允许麦克风权限');
    case 'recheck': return hint(!mic ? '开始前请先开启麦克风。' : !background || !notification ? '建议检查通知与后台运行设置。' : '检查完成，录音权限和后台设置正常。');
    case 'reconcile': return reconcile(button);
    case 'confirm-unpair':
      scenarioVersion++;
      connection = 'local';
      clearTimeout(syncTimeout);
      closePanel();
      refresh();
      return toast('已解除配对，录音将保存在手机');
    case 'filter':
      filter = value;
      listOffset = 0;
      drawMail();
      return $(`[data-do="filter:${filter}"]`).focus({preventScroll:true});
    case 'vote': return decide(value);
    case 'undo': return undo();
    case 'play':
      selectAudio(button.closest('.note'));
      if (!player.paused) return player.pause();
      return player.play().catch(err => {
        if (err.name !== 'AbortError') toast('示例音频无法播放，请重新打开原型');
      });
    default: return;
  }
  button.setAttribute('aria-checked',button.getAttribute('aria-checked') !== 'true');
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.isComposing || sheet.open || ritual.open) return;
  if (!delivery.hidden && !delivery.inert) {
    endDelivery();
    $('#mailbox').focus({preventScroll:true});
  } else if (!$('#inbox').hidden) back();
});
companion.colors();
scenario('daily');
restoreReview();
listen();
