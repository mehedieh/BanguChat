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
const MAX_PARTNERS = 2;    // groups of 2-3 people (minimum 2)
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

// Stop searching and go back to the topic screen
async function cancelSearch() {
    searchToken++;                       // invalidates any running search callbacks
    if (activeSearch) {
        const { lobbyRef, myLobbyRef, myInviteRef } = activeSearch;
        lobbyRef.off(); myInviteRef.off();
        clearInterval(lobbyHeartbeat);
        myLobbyRef.onDisconnect().cancel(); myInviteRef.onDisconnect().cancel();
        try { await Promise.all([myLobbyRef.remove(), myInviteRef.remove()]); } catch (e) { console.warn(e); }
        activeSearch = null;
    }
    loadingIndicator.classList.add('hidden');
    findChatBtn.disabled = !ageCheckbox.checked;
}
cancelSearchBtn.addEventListener('click', cancelSearch);

//
// STEP 3b: AUTOMATIC DATABASE CLEANUP
//
// Firebase Realtime Database has no built-in expiry, so cleanup is done here:
//  - cleanupSession(): wipes everything belonging to a group when its session ends
//  - cleanupStaleData(): sweeps leftovers (ghost lobby users, unread invites,
//    empty rooms, orphaned messages). Runs on load, when searching, and every 2 min.
let serverOffset = 0;
database.ref('.info/serverTimeOffset').on('value', s => { serverOffset = s.val() || 0; });
const serverNow = () => Date.now() + serverOffset;

const STALE_MS = 2 * 60 * 1000;   // lobby/invite entries older than this are ghosts

function cleanupSession(roomId, memberIds = []) {
    const updates = {};
    if (roomId) {
        updates[`chatRooms/${roomId}`] = null;
        updates[`messages/${roomId}`] = null;
    }
    [userId, ...memberIds].forEach(id => {
        updates[`lobby/${id}`] = null;
        updates[`user_invites/${id}`] = null;
    });
    return database.ref().update(updates);
}

async function cleanupStaleData() {
    if (!userId) return;
    try {
        const now = serverNow();
        const [lobbySnap, inviteSnap, roomsSnap] = await Promise.all([
            database.ref('lobby').once('value'),
            database.ref('user_invites').once('value'),
            database.ref('chatRooms').once('value')
        ]);
        const updates = {};

        lobbySnap.forEach(c => {
            const d = c.val();
            if (c.key === userId) return;
            if (!d || !d.timestamp || now - d.timestamp > STALE_MS) updates[`lobby/${c.key}`] = null;
        });
        inviteSnap.forEach(c => {
            const d = c.val();
            if (c.key === userId) return;
            if (!d || !d.timestamp || now - d.timestamp > STALE_MS) updates[`user_invites/${c.key}`] = null;
        });
        // Rooms nobody is in any more (their messages go with them)
        roomsSnap.forEach(c => {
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
// STEP 4: USER MATCHING LOGIC (WITH CRITICAL MESSAGING FIX)
//
// Atomically claim a lobby user so two people can never grab each other at once.
function claimNode(ref) {
    return ref.transaction(cur => {
        if (cur && typeof cur === 'object' && !cur.claimedBy) return { ...cur, claimedBy: userId };
        return undefined; // missing or already claimed: abort
    }).then(result => result.committed);
}

async function findOrCreateChat() {
    const lobbyRef = database.ref('lobby');
    const myLobbyRef = lobbyRef.child(userId);
    const myInviteRef = database.ref(`user_invites/${userId}`);
    const token = ++searchToken;
    activeSearch = { lobbyRef, myLobbyRef, myInviteRef };
    myInviteRef.onDisconnect().remove();   // unread invite disappears if we leave
    setTimeout(cleanupStaleData, 4000);    // clear ghosts shortly after (not on the critical path)

    // Part 1: wait for a direct invitation from someone who matched with us.
    myInviteRef.on('value', async (snapshot) => {
        if (token !== searchToken || !snapshot.exists() || chatStarted || chatRoomId) return;
        chatRoomId = snapshot.val().roomId;
        myInviteRef.off();
        myInviteRef.remove();
        lobbyRef.off();
        clearInterval(lobbyHeartbeat);
        myLobbyRef.onDisconnect().cancel();
        myLobbyRef.remove();
        await startChat();
    });

    // Part 2: join the lobby.
    try {
        await myLobbyRef.set({
            interests: selectedInterests,
            username: userName,
            timestamp: firebase.database.ServerValue.TIMESTAMP
        });
    } catch (err) {
        showDbError(err);
        return;
    }
    if (token !== searchToken) { myLobbyRef.remove(); return; }   // cancelled while joining
    myLobbyRef.onDisconnect().remove();

    // Keep our timestamp fresh while waiting so others know we are still here.
    lobbyHeartbeat = setInterval(() => {
        myLobbyRef.child('timestamp').set(firebase.database.ServerValue.TIMESTAMP);
    }, 30000);

    // Part 3: look for partners. A chat needs at least 2 people (you + 1 partner).
    lobbyRef.on('value', async (snapshot) => {
        if (token !== searchToken) return;
        if (chatRoomId) { lobbyRef.off(); return; }
        if (matching) return;
        const lobbyUsers = snapshot.val();
        if (!lobbyUsers) return;

        const me = lobbyUsers[userId];
        if (me && me.claimedBy && me.claimedBy !== userId) return; // someone is already forming a chat with us

        const now = serverNow();
        const MAX_LOBBY_AGE_MS = 90 * 1000; // heartbeat refreshes every 30s
        // Only the user with the larger ID starts a chat with a pair, so two people
        // never grab each other at the same moment (no waiting, no retries).
        const potentialPartners = Object.entries(lobbyUsers).filter(([id, data]) =>
            id < userId &&
            data && Array.isArray(data.interests) && !data.claimedBy &&
            (!data.timestamp || now - data.timestamp < MAX_LOBBY_AGE_MS) &&
            (selectedInterests.includes('Random') || data.interests.includes('Random') ||
             data.interests.some(interest => selectedInterests.includes(interest)))
        );
        if (potentialPartners.length < 1) return;

        matching = true;
        try {
            const targets = potentialPartners.slice(0, MAX_PARTNERS).map(([id]) => id);
            // Claim ourselves and every partner at the same time (one round trip)
            const results = await Promise.all([
                claimNode(myLobbyRef),
                ...targets.map(pid => claimNode(lobbyRef.child(pid)))
            ]);
            const selfOk = results[0];
            const claimed = targets.filter((pid, i) => results[i + 1]);
            const release = ids => Promise.all(ids.map(pid => lobbyRef.child(pid).child('claimedBy').remove())).catch(() => {});

            if (!selfOk || token !== searchToken || chatRoomId) {   // someone claimed us first, or we cancelled
                await release(claimed);
                return;
            }
            if (claimed.length === 0) {                              // nobody available after all
                await myLobbyRef.child('claimedBy').remove();
                return;
            }

            const newChatRoomId = [userId, ...claimed].sort().join('_');
            lobbyRef.off();
            chatRoomId = newChatRoomId;
            myInviteRef.off();
            clearInterval(lobbyHeartbeat);
            myLobbyRef.onDisconnect().cancel();

            // Invite partners and open our own chat at the same time
            await Promise.all([
                ...claimed.map(pid => database.ref(`user_invites/${pid}`).set({
                    roomId: newChatRoomId,
                    timestamp: firebase.database.ServerValue.TIMESTAMP
                })),
                startChat()
            ]);

            // Tidy up in the background
            myInviteRef.remove();
            myLobbyRef.remove();
            claimed.forEach(pid => lobbyRef.child(pid).remove());
        } catch (err) {
            showDbError(err);
        } finally {
            matching = false;
        }
    });
}


//
// STEP 5: CHAT ROOM FUNCTIONALITY
//
async function startChat() {
    if (chatStarted) return;           // FIX: never start twice (this caused every message to arrive twice)
    chatStarted = true;

    interestSelectionDiv.classList.add('hidden');
    chatContainerDiv.classList.remove('hidden');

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

// Sends a text message
function sendMessage() {
    // FIX: Check if the button is already disabled to prevent rapid-fire sends.
    if (sendBtn.disabled) return;
    const text = messageInput.value.trim();
    if (text === '') return;
    if (containsLink(text)) {
        showNotice('Links are not allowed. Only text and emoji.');
        return;
    }
    
    // FIX: Disable the button immediately.
    sendBtn.disabled = true;

    const message = {
        type: 'text',
        content: text,
        senderId: userId,
        username: userName,
        timestamp: firebase.database.ServerValue.TIMESTAMP
    };

    database.ref(`messages/${chatRoomId}`).push(message)
        .then(() => {
            messageInput.value = '';
            stickerPanel.classList.add('hidden');
            database.ref(`chatRooms/${chatRoomId}/typing/${userId}`).remove();
        })
        .catch((error) => console.error("Error sending message: ", error))
        .finally(() => {
            // FIX: Re-enable the button after the operation is complete.
            sendBtn.disabled = false;
            messageInput.focus();
        });
}

// Event Listeners for sending
sendBtn.addEventListener('click', sendMessage);
messageInput.addEventListener('keyup', (e) => { if (e.key === 'Enter') sendMessage(); });
messageInput.addEventListener('input', () => {
    const typingRef = database.ref(`chatRooms/${chatRoomId}/typing/${userId}`);
    typingRef.set({ username: userName });
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => typingRef.remove(), 2000);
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

leaveChatBtn.addEventListener('click', async () => {
    if (!chatRoomId || leaving || closing) return;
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
                [`lobby/${userId}`]: null,
                [`user_invites/${userId}`]: null
            });
        }
    } catch (err) {
        console.warn(err);
    }
    window.location.reload();
});

//
// STEP 8: INITIALIZE THE APP
//
initializeStickerPanel();

// Live count of people currently waiting in the lobby
authReady.then(() => {
    // Sweep leftovers now, then every ~5 minutes while the page is visible (random offset spreads the load)
    cleanupStaleData();
    setInterval(() => { if (document.visibilityState === 'visible') cleanupStaleData(); },
                5 * 60 * 1000 + Math.floor(Math.random() * 60000));

    const el = document.getElementById('online-count');
    if (!el) return;
    database.ref('lobby').on('value', snap => {
        const now = serverNow();
        let n = 0;
        snap.forEach(child => {
            const d = child.val();
            if (d && (!d.timestamp || now - d.timestamp < 90000)) n++;
        });
        el.textContent = n === 1 ? '1 PERSON WAITING' : n + ' PEOPLE WAITING';
    }, () => { el.textContent = ''; });
});
