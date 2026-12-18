//
// STEP 1: FIREBASE CONFIGURATION & INITIALIZATION
//
// =================== IMPORTANT ===================
//      REPLACE THIS WITH YOUR OWN FIREBASE CONFIG
// ===============================================
const firebaseConfig = {
    apiKey: "AIzaSyCqsB2fxyc2ZSXJ5k-4zRBtGRfWA13eJmI",
    authDomain: "banguchat.firebaseapp.com",
    projectId: "banguchat",
    storageBucket: "banguchat.firebasestorage.app",
    messagingSenderId: "402273986567",
    appId: "1:402273986567:web:e092bedced2d0ef94362a2",
    measurementId: "G-TTKDZYCT23"
};

// Initialize Firebase
// If your Realtime Database is NOT in us-central1, uncomment and paste the exact URL
// from Firebase Console > Build > Realtime Database (top of the Data tab):
// firebaseConfig.databaseURL = "https://YOUR-DB-NAME.REGION.firebasedatabase.app";
firebase.initializeApp(firebaseConfig);
const database = firebase.database();

// Show a clear message when the database refuses or can't be reached
function showDbError(err) {
    console.error('Firebase error:', err);
    const code = err && err.code ? err.code : 'unknown';
    alert('Could not connect to the chat database (' + code + '). ' +
          (authError
              ? 'Sign-in failed (' + authError + '). Enable Anonymous sign-in in Firebase Authentication.'
              : code === 'PERMISSION_DENIED'
                  ? 'The database rules are blocking access.'
                  : 'Please check the database URL and rules.'));
    window.location.reload();
}

//
// STEP 2: DOM ELEMENT REFERENCES & GLOBAL STATE VARIABLES
//
const interestSelectionDiv = document.getElementById('interest-selection-container');
const interestsList = document.getElementById('interests-list');
const findChatBtn = document.getElementById('find-chat-btn');
const loadingIndicator = document.getElementById('loading-indicator');

const chatContainerDiv = document.getElementById('chat-container');
const chatMessagesDiv = document.getElementById('chat-messages');
const messageInput = document.getElementById('message-input');
const sendBtn = document.getElementById('send-btn');
const leaveChatBtn = document.getElementById('leave-chat-btn');
const userPresenceDiv = document.getElementById('user-presence');
const typingIndicatorDiv = document.getElementById('typing-indicator');
const stickerBtn = document.getElementById('sticker-btn');
const stickerPanel = document.getElementById('sticker-panel');

let selectedInterests = [];
let userId = null; // set after anonymous sign-in
const ANIMALS = { Fox:'🦊', Owl:'🦉', Panda:'🐼', Tiger:'🐯', Wolf:'🐺', Koala:'🐨', Otter:'🦦', Lion:'🦁', Frog:'🐸', Hawk:'🦅' };
const NAME_COLORS = ['Blue','Red','Green','Gold','Pink','Teal','Violet','Amber'];
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
let userName = pick(NAME_COLORS) + ' ' + pick(Object.keys(ANIMALS));   // e.g. "Blue Fox"
let searchToken = 0, activeSearch = null;
const blockedUsers = new Set();
const recentMessages = [];

// Anonymous sign-in gives every visitor a private, secure ID.
// If it is unavailable (e.g. not enabled yet) we fall back to a temporary ID so the app keeps working.
let authError = null;
// Persistence NONE: every page load / tab is its own anonymous person. Without this, all tabs of the
// same browser would share ONE identity and could never be matched with each other.
const authReady = Promise.resolve()
    .then(() => firebase.auth().setPersistence(firebase.auth.Auth.Persistence.NONE))
    .then(() => firebase.auth().signInAnonymously())
    .then(cred => { userId = cred.user.uid; return true; })
    .catch(err => {
        authError = err && err.code ? err.code : String(err);
        console.warn('Anonymous sign-in unavailable, using temporary ID:', err);
        userId = 'user_' + Math.random().toString(36).substr(2, 9);
        return false;
    });
let chatRoomId = null;
let chatUsers = {};
let typingTimeout;
let lobbyHeartbeat;
let chatStarted = false;   // guards against starting the chat twice (caused duplicate messages)
let matching = false;      // one matching attempt at a time
let hadGroup = false;      // true once at least 2 people were in the room together
let leaving = false, closing = false, startTimer;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Emoji picker data (emoji only: no images and no links are allowed in this chat)
const EMOJIS = ['😀','😂','🤣','😊','😍','😘','😎','🤔','😅','😭','😡','🥳',
    '😴','🤯','😱','🙄','😏','🥺','🤗','🙏','👍','👎','👏','🙌','💪','✌️','👋','🤝',
    '❤️','💔','🔥','✨','🎉','💯','🌹','☕','🍕','🎶','⚽','🌍'];

// Detects links / web addresses, including simple obfuscations like "site . com"
const LINK_PATTERN = /(https?:|ftp:|www\.|\bt\.me\b|[a-z0-9-]+\s*\.\s*(com|net|org|io|app|me|ly|gg|xyz|co|info|biz|link|site|online|shop|dev|bd)\b|[a-z0-9-]+\.[a-z]{2,}\/)/i;
const containsLink = text => LINK_PATTERN.test(text.replace(/\s*\[?\(?dot\)?\]?\s*/gi, '.'));

// True when a message is only 1-3 emoji (shown large, without a bubble)
function isEmojiOnly(text) {
    const t = text.trim();
    if (!/^(?:\p{Extended_Pictographic}|\u200d|\ufe0f|\s)+$/u.test(t)) return false;
    return (t.match(/\p{Extended_Pictographic}/gu) || []).length <= 3;
}

// Small temporary notice above the message box
function showNotice(text) {
    typingIndicatorDiv.textContent = text;
    setTimeout(() => { if (typingIndicatorDiv.textContent === text) typingIndicatorDiv.textContent = ''; }, 2500);
}

//
// STEP 3: INITIALIZATION & EVENT LISTENERS
//

// Fills the emoji panel; tapping an emoji adds it to the message box
function initializeStickerPanel() {
    EMOJIS.forEach(emoji => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'emoji-item';
        btn.textContent = emoji;
        btn.addEventListener('click', () => {
            messageInput.value += emoji;
            messageInput.focus();
        });
        stickerPanel.appendChild(btn);
    });
}

interestsList.addEventListener('click', (e) => {
    if (e.target.classList.contains('interest-btn')) {
        const interest = e.target.innerText;
        e.target.classList.toggle('selected');
        if (selectedInterests.includes(interest)) {
            selectedInterests = selectedInterests.filter(i => i !== interest);
        } else {
            selectedInterests.push(interest);
        }
    }
});

const ageCheckbox = document.getElementById('age-check');
const cancelSearchBtn = document.getElementById('cancel-search-btn');
const reportBtn = document.getElementById('report-btn');
ageCheckbox.addEventListener('change', () => { findChatBtn.disabled = !ageCheckbox.checked; });

findChatBtn.addEventListener('click', async () => {
    if (!ageCheckbox.checked) { alert('Please confirm you are 18 or older.'); return; }
    if (selectedInterests.length === 0) {
        alert('Please select at least one interest.');
        return;
    }
    loadingIndicator.classList.remove('hidden');
    findChatBtn.disabled = true;
    await authReady;
    findOrCreateChat();
});


//
// STEP 3b: LIGHT CLEANUP
//
// Matching no longer downloads any shared lists, so it stays fast with thousands of users.
let serverOffset = 0;
database.ref('.info/serverTimeOffset').on('value', s => { serverOffset = s.val() || 0; });
const serverNow = () => Date.now() + serverOffset;
const TS = firebase.database.ServerValue.TIMESTAMP;

// Every topic button is its own waiting queue
const QUEUE_NAMES = Array.from(interestsList.querySelectorAll('.interest-btn')).map(b => b.innerText.trim());
const QUEUE_TTL = 90 * 1000;   // a waiting person who has not refreshed for this long is a ghost
const CLAIM_TTL = 20 * 1000;   // a half-finished match older than this is abandoned

function cleanupSession(roomId, memberIds = []) {
    const updates = {};
    if (roomId) {
        updates[`chatRooms/${roomId}`] = null;
        updates[`messages/${roomId}`] = null;
    }
    [userId, ...memberIds].forEach(id => {
        updates[`user_invites/${id}`] = null;
        updates[`claims/${id}`] = null;
        QUEUE_NAMES.forEach(q => { updates[`queue/${q}/${id}`] = null; });
    });
    return database.ref().update(updates);
}

// Occasionally (10% of visits) remove rooms nobody is in. Only looks at 30 rooms, so it is cheap.
async function sweepOrphans() {
    if (!userId || Math.random() > 0.1) return;
    try {
        const snap = await database.ref('chatRooms').limitToFirst(30).once('value');
        const updates = {};
        snap.forEach(c => {
            if (c.key === chatRoomId) return;
            if (!c.child('presence').exists()) {
                updates[`chatRooms/${c.key}`] = null;
                updates[`messages/${c.key}`] = null;
            }
        });
        if (Object.keys(updates).length) await database.ref().update(updates);
    } catch (err) {
        console.warn('Cleanup skipped:', err);
    }
}

//
// STEP 4: USER MATCHING (OMEGLE STYLE: ONE WAITING QUEUE PER TOPIC, PAIRS OF 2)
//
// 1. You join the queue of each topic you picked and wait.
// 2. You also peek at a few people waiting in matching queues (a tiny read, not the whole lobby).
// 3. To pair up, you "claim" the other person and yourself. A claim can only be taken by one person,
//    so two people can never grab the same stranger.
let scanTimer = null;

function claim(ref) {
    return ref.transaction(cur => {
        if (cur === null) return { by: userId, ts: TS };                          // free (or not loaded yet)
        if (cur && cur.by === userId) return cur;                                 // already mine
        if (cur && cur.ts && serverNow() - cur.ts > CLAIM_TTL) return { by: userId, ts: TS };   // abandoned
        return undefined;                                                         // taken by someone else
    }).then(result => result.committed);
}

function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

// Stop waiting: drop out of all queues and stop all timers
function stopSearching() {
    clearTimeout(scanTimer);
    clearInterval(lobbyHeartbeat);
    if (!activeSearch) return Promise.resolve();
    const { myInviteRef, myQueueRefs } = activeSearch;
    activeSearch = null;
    myInviteRef.off();
    [myInviteRef, ...myQueueRefs].forEach(r => r.onDisconnect().cancel());
    return Promise.all([myInviteRef.remove(), ...myQueueRefs.map(r => r.remove())]).catch(() => {});
}

async function tryMatch(token, scanQueues) {
    if (matching || token !== searchToken || chatRoomId) return;
    matching = true;
    try {
        const now = serverNow();
        const snaps = await Promise.all(scanQueues.map(q => database.ref(`queue/${q}`).limitToFirst(20).once('value')));
        const found = new Set();
        snaps.forEach((snap, i) => snap.forEach(c => {
            const d = c.val();
            if (c.key === userId) return;
            if (!d || !d.ts || now - d.ts > QUEUE_TTL) {
                database.ref(`queue/${scanQueues[i]}/${c.key}`).remove().catch(() => {});   // ghost: sweep it away
            } else {
                found.add(c.key);
            }
        }));

        for (const cid of shuffle([...found])) {
            if (token !== searchToken || chatRoomId) return;
            const theirClaim = database.ref(`claims/${cid}`);
            if (!(await claim(theirClaim))) continue;                  // someone else got them: try the next one
            if (!(await claim(database.ref(`claims/${userId}`)))) {    // someone got us first: let go and wait
                theirClaim.remove().catch(() => {});
                return;
            }
            if (token !== searchToken || chatRoomId) { theirClaim.remove().catch(() => {}); return; }

            // Matched: open the room and invite them
            const newChatRoomId = [userId, cid].sort().join('_');
            chatRoomId = newChatRoomId;
            await stopSearching();
            await Promise.all([
                database.ref(`user_invites/${cid}`).set({ roomId: newChatRoomId, timestamp: TS }),
                startChat()
            ]);
            return;
        }
    } catch (err) {
        showDbError(err);
    } finally {
        matching = false;
    }
}

// Re-check now and then (rarely needed: whoever arrives second finds the first one at once)
function scheduleScan(token, scanQueues, attempt = 0) {
    const delay = Math.min(1500 * Math.pow(1.6, attempt), 10000) * (0.8 + Math.random() * 0.4);
    scanTimer = setTimeout(async () => {
        if (token !== searchToken || chatRoomId) return;
        await tryMatch(token, scanQueues);
        if (token === searchToken && !chatRoomId) scheduleScan(token, scanQueues, attempt + 1);
    }, delay);
}

// Stop searching and go back to the topic screen
async function cancelSearch() {
    searchToken++;                       // invalidates any running search callbacks
    await stopSearching();
    database.ref(`claims/${userId}`).remove().catch(() => {});
    loadingIndicator.classList.add('hidden');
    findChatBtn.disabled = !ageCheckbox.checked;
}
cancelSearchBtn.addEventListener('click', cancelSearch);

async function findOrCreateChat() {
    const token = ++searchToken;
    const wantsRandom = selectedInterests.includes('Random');
    // I wait in the queue of every topic I picked ("Random" people wait in the Random queue)
    const myQueues = wantsRandom ? ['Random'] : [...selectedInterests];
    // I look for people in my topics + the Random queue (Random people look everywhere)
    const scanQueues = wantsRandom ? [...QUEUE_NAMES] : [...new Set([...selectedInterests, 'Random'])];

    const myInviteRef = database.ref(`user_invites/${userId}`);
    const myClaimRef = database.ref(`claims/${userId}`);
    const myQueueRefs = myQueues.map(q => database.ref(`queue/${q}/${userId}`));
    activeSearch = { myInviteRef, myQueueRefs };
    // If the tab closes, everything of ours disappears by itself
    [myInviteRef, myClaimRef, ...myQueueRefs].forEach(r => r.onDisconnect().remove());

    try {
        await Promise.all([myClaimRef.remove(), myInviteRef.remove()]);   // start from a clean slate
    } catch (err) { showDbError(err); return; }
    if (token !== searchToken) return;

    // Wait for an invitation from someone who matches with us
    myInviteRef.on('value', async (snapshot) => {
        if (token !== searchToken || !snapshot.exists() || chatStarted || chatRoomId) return;
        const rid = snapshot.val().roomId;
        if (typeof rid !== 'string' || !rid.includes(userId)) return;
        chatRoomId = rid;
        await stopSearching();
        await startChat();
    });

    // Join the queues
    try {
        await Promise.all(myQueueRefs.map(r => r.set({ ts: TS, username: userName })));
    } catch (err) {
        showDbError(err);
        return;
    }
    if (token !== searchToken) { myQueueRefs.forEach(r => r.remove()); return; }   // cancelled while joining

    // Keep our entries fresh so others know we are still here (no one listens to these: no traffic fan-out)
    lobbyHeartbeat = setInterval(() => {
        myQueueRefs.forEach(r => r.child('ts').set(TS));
    }, 30000);

    await tryMatch(token, scanQueues);            // instant match if someone is already waiting
    if (token === searchToken && !chatRoomId) scheduleScan(token, scanQueues);
}


//
// STEP 5: CHAT ROOM FUNCTIONALITY
//
async function startChat() {
    if (chatStarted) return;           // FIX: never start twice (this caused every message to arrive twice)
    chatStarted = true;

    interestSelectionDiv.classList.add('hidden');
    chatContainerDiv.classList.remove('hidden');
    document.body.classList.add('in-chat');   // pauses the background animation

    const myPresenceRef = database.ref(`chatRooms/${chatRoomId}/presence/${userId}`);
    myPresenceRef.onDisconnect().remove();
    await myPresenceRef.set({ username: userName }).catch(showDbError);

    listenForMessages();
    listenForTyping();
    listenForPresenceChanges();
    listenForRoomClosure();

    // A chat needs at least 2 people: if nobody else shows up, end it.
    startTimer = setTimeout(() => {
        if (!hadGroup) closeRoom('Nobody else joined. Please try again.');
    }, 30000);
}

// End the chat for this user, wipe the room's data, and return to the start screen.
function closeRoom(message) {
    if (closing || leaving) return;
    closing = true;
    clearTimeout(startTimer);
    if (message) alert(message);
    cleanupSession(chatRoomId, Object.keys(chatUsers))
        .catch(err => console.warn(err))
        .finally(() => window.location.reload());
}

function listenForMessages() {
    const messagesRef = database.ref(`messages/${chatRoomId}`);
    messagesRef.on('child_added', snapshot => {
        displayMessage(snapshot.key, snapshot.val());
    });
    messagesRef.on('child_removed', snapshot => {
        const el = document.getElementById(snapshot.key);
        if (el) el.remove();
    });
}

function listenForTyping() {
    const typingRef = database.ref(`chatRooms/${chatRoomId}/typing`);
    typingRef.on('value', snap => {
        const typingUsers = snap.val() || {};
        delete typingUsers[userId];
        const names = Object.values(typingUsers).map(u => u.username);
        typingIndicatorDiv.textContent = names.length > 0 ? `${names.join(', ')} is typing...` : '';
    });
}

function listenForPresenceChanges() {
    const presenceRef = database.ref(`chatRooms/${chatRoomId}/presence`);
    presenceRef.on('value', (snap) => {
        chatUsers = snap.val() || {};
        const count = Object.keys(chatUsers).length;
        updatePresenceUI();
        if (count >= 2) {
            hadGroup = true;
            clearTimeout(startTimer);
        } else if (hadGroup && !leaving) {
            // Only one person is left, so the chat can't continue (minimum is 2).
            closeRoom('Everyone else has left, so this chat has ended.');
        }
    });
}

function listenForRoomClosure() {
    const roomRef = database.ref(`chatRooms/${chatRoomId}`);
    roomRef.on('value', (snap) => {
        if (!snap.exists() && !closing && !leaving) closeRoom('This chat has ended.');
    });
}

//
// STEP 6: SENDING MESSAGES (TEXT & STICKERS) - WITH DOUBLE-SEND FIX
//

// Typing indicator: one write when you start typing, one when you stop (not one per keystroke)
let iAmTyping = false;
function stopTyping() {
    clearTimeout(typingTimeout);
    if (iAmTyping && chatRoomId) {
        iAmTyping = false;
        database.ref(`chatRooms/${chatRoomId}/typing/${userId}`).remove().catch(() => {});
    }
}

// Sends a text message. The box clears instantly: it does not wait for the server.
let lastSentAt = 0;
function sendMessage() {
    const text = messageInput.value.trim();
    if (text === '' || !chatRoomId) return;
    if (containsLink(text)) {
        showNotice('Links are not allowed. Only text and emoji.');
        return;
    }
    const nowMs = Date.now();
    if (nowMs - lastSentAt < 400) return;          // light flood guard (also stops accidental double sends)
    lastSentAt = nowMs;

    messageInput.value = '';
    stickerPanel.classList.add('hidden');
    messageInput.focus();
    stopTyping();

    database.ref(`messages/${chatRoomId}`).push({
        type: 'text',
        content: text,
        senderId: userId,
        username: userName,
        timestamp: TS
    }).catch((error) => {
        console.error('Error sending message: ', error);
        if (!messageInput.value) messageInput.value = text;   // give the text back so nothing is lost
        showNotice('Message failed. Please try again.');
    });
}

// Event Listeners for sending
sendBtn.addEventListener('click', sendMessage);
messageInput.addEventListener('keyup', (e) => { if (e.key === 'Enter') sendMessage(); });
messageInput.addEventListener('input', () => {
    if (!chatRoomId) return;
    if (!iAmTyping) {
        iAmTyping = true;
        database.ref(`chatRooms/${chatRoomId}/typing/${userId}`).set({ username: userName });
    }
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(stopTyping, 2000);
});
stickerBtn.addEventListener('click', () => stickerPanel.classList.toggle('hidden'));

//
// STEP 7: UI DISPLAY AND ACTIONS
//
function hashString(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return h;
}
const AVATAR_COLORS = ['#3b6ea5', '#00796B', '#C2185B', '#F57C00', '#512DA8', '#D32F2F', '#5d4037', '#455a64'];

// Same name = same emoji and colour on everybody's screen
function getUserAvatar(uid, uname) {
    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.style.backgroundColor = AVATAR_COLORS[hashString(uname) % AVATAR_COLORS.length];
    avatar.textContent = ANIMALS[uname.split(' ').pop()] || uname.charAt(0).toUpperCase();
    avatar.title = 'Tap to block this user';
    avatar.addEventListener('click', () => blockUser(uid, uname));
    return avatar;
}

// Hide everything from one user, on this device only
function blockUser(uid, uname) {
    if (!confirm(`Block ${uname}? You won't see their messages.`)) return;
    blockedUsers.add(uid);
    document.querySelectorAll('.message-group').forEach(el => { if (el.dataset.sender === uid) el.remove(); });
}

// Shows text and emoji only; images, stickers and links are blocked
function displayMessage(msgId, message) {
    if (document.getElementById(msgId)) return;                     // ignore duplicates
    if (message.type !== 'text' || typeof message.content !== 'string') return;
    if (blockedUsers.has(message.senderId)) return;

    const linkBlocked = containsLink(message.content);
    const text = linkBlocked ? '🚫 Link removed' : message.content;
    recentMessages.push({ senderId: message.senderId, username: message.username, content: text });
    if (recentMessages.length > 30) recentMessages.shift();

    const msgGroup = document.createElement('div');
    msgGroup.className = 'message-group';
    msgGroup.id = msgId;
    msgGroup.dataset.sender = message.senderId;

    const msgContent = document.createElement('div');
    msgContent.className = 'message-content';
    const isMine = message.senderId === userId;

    if (!isMine) {
        const nameEl = document.createElement('p');
        nameEl.className = 'message-name';
        nameEl.textContent = message.username || 'Guest';
        msgContent.appendChild(nameEl);
    }
    const msgText = document.createElement('p');
    msgText.className = 'message-text';
    msgText.textContent = text;
    if (!linkBlocked && isEmojiOnly(message.content)) msgContent.classList.add('emoji-only');
    msgContent.appendChild(msgText);

    const msgTime = document.createElement('p');
    msgTime.className = 'message-time';
    msgTime.textContent = new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    msgContent.appendChild(msgTime);

    if (isMine) {
        msgGroup.classList.add('sent');
    } else {
        msgGroup.classList.add('received');
        msgGroup.appendChild(getUserAvatar(message.senderId, message.username || 'Guest'));
    }
    msgGroup.appendChild(msgContent);
    chatMessagesDiv.appendChild(msgGroup);
    chatMessagesDiv.scrollTop = chatMessagesDiv.scrollHeight;

    // After 60s the message fades away and its sender also deletes it from the database
    setTimeout(() => {
        const el = document.getElementById(msgId);
        if (el) {
            el.style.transition = 'opacity 0.5s ease';
            el.style.opacity = '0';
            setTimeout(() => el.remove(), 500);
        }
        if (isMine && chatRoomId) database.ref(`messages/${chatRoomId}/${msgId}`).remove().catch(() => {});
    }, 60000);
}

// Report this chat to the site owner (kept for review in the Firebase console)
reportBtn.addEventListener('click', async () => {
    if (!chatRoomId) return;
    if (!confirm('Report this chat for abuse? The latest messages will be sent for review.')) return;
    try {
        await database.ref('reports').push({
            roomId: chatRoomId,
            reporterId: userId,
            timestamp: firebase.database.ServerValue.TIMESTAMP,
            messages: recentMessages.slice(-20)
        });
        showNotice('Report sent. Thank you.');
    } catch (err) {
        console.warn(err);
        showNotice('Could not send the report.');
    }
});

function updatePresenceUI() {
    userPresenceDiv.innerHTML = '';
    const userCount = Object.keys(chatUsers).length;
    const presenceEl = document.createElement('div');
    presenceEl.className = 'presence-indicator';
    presenceEl.textContent = `${userCount} Users Online`;
    userPresenceDiv.appendChild(presenceEl);
}

async function endChat(goNext) {
    if (!chatRoomId || leaving || closing) return;
    if (goNext) sessionStorage.setItem('bc_next', JSON.stringify(selectedInterests));   // search again after reload
    leaving = true;
    clearTimeout(startTimer);
    try {
        const snap = await database.ref(`chatRooms/${chatRoomId}/presence`).once('value');
        if (snap.numChildren() <= 2) {
            // We are the 2nd-last person: the chat ends for everyone.
            await cleanupSession(chatRoomId, Object.keys(chatUsers));
        } else {
            // Others remain: just remove ourselves and let the chat continue.
            await database.ref().update({
                [`chatRooms/${chatRoomId}/presence/${userId}`]: null,
                [`chatRooms/${chatRoomId}/typing/${userId}`]: null,
                [`claims/${userId}`]: null,
                [`user_invites/${userId}`]: null
            });
        }
    } catch (err) {
        console.warn(err);
    }
    window.location.reload();
}
leaveChatBtn.addEventListener('click', () => endChat(false));
document.getElementById('next-btn').addEventListener('click', () => endChat(true));

//
// STEP 8: INITIALIZE THE APP
//
initializeStickerPanel();

authReady.then(() => {
    setTimeout(sweepOrphans, 5000);

    // "Next": come back from a chat and start searching again with the same topics
    const nextData = sessionStorage.getItem('bc_next');
    if (nextData) {
        sessionStorage.removeItem('bc_next');
        try {
            const topics = JSON.parse(nextData);
            if (Array.isArray(topics) && topics.length) {
                interestsList.querySelectorAll('.interest-btn').forEach(btn => {
                    if (topics.includes(btn.innerText)) btn.classList.add('selected');
                });
                selectedInterests = topics.filter(t => QUEUE_NAMES.includes(t));
                ageCheckbox.checked = true;
                findChatBtn.disabled = false;
                findChatBtn.click();
            }
        } catch (e) { /* ignore */ }
    }
});
