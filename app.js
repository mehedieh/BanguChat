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
          (code === 'PERMISSION_DENIED'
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
let userId = 'user_' + Math.random().toString(36).substr(2, 9);
let userName = 'User' + Math.floor(Math.random() * 1000);
let chatRoomId = null;
let chatUsers = {};
let typingTimeout;
let lobbyHeartbeat;

// Sticker Data: animated stickers from Google's Noto Animated Emoji CDN
// (no API key needed). Each entry is the emoji's Unicode code point.
const STICKER_CODES = [
    '1f602', // laughing
    '1f60d', // heart eyes
    '1f60e', // cool
    '1f62d', // crying
    '1f621', // angry
    '1f973', // party
    '1f525', // fire
    '2764_fe0f', // heart
    '1f44d', // thumbs up
    '1f389', // celebration
    '1f914', // thinking
    '1f631'  // shocked
];
const stickers = STICKER_CODES.map(code =>
    `https://fonts.gstatic.com/s/e/notoemoji/latest/${code}/512.gif`
);

//
// STEP 3: INITIALIZATION & EVENT LISTENERS
//

// Populates the sticker panel with clickable stickers
function initializeStickerPanel() {
    stickers.forEach(url => {
        const stickerImg = document.createElement('img');
        stickerImg.src = url;
        stickerImg.className = 'sticker-item';
        stickerImg.loading = 'lazy';
        stickerImg.onerror = () => stickerImg.remove();
        stickerImg.addEventListener('click', () => {
            sendSticker(url);
            stickerPanel.classList.add('hidden'); // Hide panel after sending
        });
        stickerPanel.appendChild(stickerImg);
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

findChatBtn.addEventListener('click', () => {
    if (selectedInterests.length === 0) {
        alert('Please select at least one interest.');
        return;
    }
    loadingIndicator.classList.remove('hidden');
    findChatBtn.disabled = true;
    findOrCreateChat();
});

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
    try {
        const now = serverNow();
        const [lobbySnap, inviteSnap, roomsSnap, msgSnap] = await Promise.all([
            database.ref('lobby').once('value'),
            database.ref('user_invites').once('value'),
            database.ref('chatRooms').once('value'),
            database.ref('messages').limitToFirst(100).once('value')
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
        // Rooms nobody is in any more
        roomsSnap.forEach(c => {
            if (c.key === chatRoomId) return;
            if (!c.child('presence').exists()) {
                updates[`chatRooms/${c.key}`] = null;
                updates[`messages/${c.key}`] = null;
            }
        });
        // Messages whose room no longer exists (and that are not brand new)
        msgSnap.forEach(c => {
            if (c.key === chatRoomId || roomsSnap.hasChild(c.key)) return;
            let latest = 0;
            c.forEach(m => { latest = Math.max(latest, m.child('timestamp').val() || 0); });
            if (!latest || now - latest > 60 * 1000) updates[`messages/${c.key}`] = null;
        });

        if (Object.keys(updates).length) await database.ref().update(updates);
    } catch (err) {
        console.warn('Cleanup skipped:', err);
    }
}

//
// STEP 4: USER MATCHING LOGIC (WITH CRITICAL MESSAGING FIX)
//
async function findOrCreateChat() {
    const lobbyRef = database.ref('lobby');
    const myLobbyRef = lobbyRef.child(userId);
    const myInviteRef = database.ref(`user_invites/${userId}`);
    myInviteRef.onDisconnect().remove();   // unread invite disappears if we leave
    cleanupStaleData();                    // clear ghosts before searching

    // Part 1: Every user listens for a direct invitation.
    myInviteRef.on('value', async (snapshot) => {
        if (snapshot.exists()) {
            chatRoomId = snapshot.val().roomId;
            myInviteRef.off();
            myInviteRef.remove();
            lobbyRef.off();
            clearInterval(lobbyHeartbeat);
            myLobbyRef.onDisconnect().cancel();
            myLobbyRef.remove();
            await startChat();
        }
    });

    // Part 2: Add self to lobby and try to become a "creator".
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
    myLobbyRef.onDisconnect().remove();

    // Keep our timestamp fresh while waiting so others know we are still here.
    lobbyHeartbeat = setInterval(() => {
        myLobbyRef.child('timestamp').set(firebase.database.ServerValue.TIMESTAMP);
    }, 30000);

    // Listen for lobby changes to find partners.
    lobbyRef.on('value', async (snapshot) => {
        if (chatRoomId) {
            lobbyRef.off();
            return;
        }
        const lobbyUsers = snapshot.val();
        if (!lobbyUsers) return;

        // Ignore ghost entries (users who closed the tab without being removed)
        // and malformed records.
        const MAX_LOBBY_AGE_MS = 90 * 1000; // heartbeat refreshes every 30s
        const now = serverNow();
        const potentialPartners = Object.entries(lobbyUsers).filter(([id, data]) =>
            id !== userId &&
            data && Array.isArray(data.interests) &&
            (!data.timestamp || now - data.timestamp < MAX_LOBBY_AGE_MS) &&
            data.interests.some(interest => selectedInterests.includes(interest))
        );

        if (potentialPartners.length >= 2) {
            lobbyRef.off();
            const partner1 = potentialPartners[0];
            const partner2 = potentialPartners[1];
            // CRITICAL FIX: Create a shared ID that is the same for all 3 users.
            const allUserIds = [userId, partner1[0], partner2[0]].sort();
            const newChatRoomId = allUserIds.join('_');

            // Invite the other two users.
            try {
                await database.ref(`user_invites/${partner1[0]}`).set({ roomId: newChatRoomId, timestamp: firebase.database.ServerValue.TIMESTAMP });
                await database.ref(`user_invites/${partner2[0]}`).set({ roomId: newChatRoomId, timestamp: firebase.database.ServerValue.TIMESTAMP });
            } catch (err) {
                showDbError(err);
                return;
            }

            // Enter the chat yourself.
            chatRoomId = newChatRoomId;
            myInviteRef.off();
            myInviteRef.remove();
            clearInterval(lobbyHeartbeat);
            myLobbyRef.onDisconnect().cancel();
            myLobbyRef.remove(); // FIX: creator used to stay in the lobby forever as a ghost
            // Take the matched partners out of the lobby so nobody else grabs them
            database.ref(`lobby/${partner1[0]}`).remove();
            database.ref(`lobby/${partner2[0]}`).remove();
            await startChat();
        }
    });
}


//
// STEP 5: CHAT ROOM FUNCTIONALITY
//
async function startChat() {
    interestSelectionDiv.classList.add('hidden');
    chatContainerDiv.classList.remove('hidden');

    const myPresenceRef = database.ref(`chatRooms/${chatRoomId}/presence/${userId}`);
    myPresenceRef.onDisconnect().remove();
    await myPresenceRef.set({ username: userName }).catch(showDbError);

    listenForMessages();
    listenForTyping();
    listenForPresenceChanges();
    listenForRoomClosure();
}

function listenForMessages() {
    const messagesRef = database.ref(`messages/${chatRoomId}`);
    messagesRef.on('child_added', snapshot => {
        displayMessage(snapshot.key, snapshot.val());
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
        updatePresenceUI();
    });
}

function listenForRoomClosure() {
    const roomRef = database.ref(`chatRooms/${chatRoomId}`);
    roomRef.on('value', (snap) => {
        if (!snap.exists()) {
            alert('The chat room has been closed.');
            cleanupSession(null)
                .catch(err => console.warn(err))
                .finally(() => window.location.reload());
        }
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
            database.ref(`chatRooms/${chatRoomId}/typing/${userId}`).remove();
        })
        .catch((error) => console.error("Error sending message: ", error))
        .finally(() => {
            // FIX: Re-enable the button after the operation is complete.
            sendBtn.disabled = false;
            messageInput.focus();
        });
}

// Sends a sticker message
function sendSticker(stickerUrl) {
    const message = {
        type: 'sticker',
        content: stickerUrl,
        senderId: userId,
        username: userName,
        timestamp: firebase.database.ServerValue.TIMESTAMP
    };
    database.ref(`messages/${chatRoomId}`).push(message);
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
const userColors = {};
function getUserAvatar(uid, uname) {
    if (!userColors[uid]) {
        const colors = ['#3700B3', '#00796B', '#C2185B', '#F57C00', '#512DA8', '#D32F2F'];
        userColors[uid] = colors[Math.floor(Math.random() * colors.length)];
    }
    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.style.backgroundColor = userColors[uid];
    avatar.textContent = uname.charAt(0).toUpperCase();
    return avatar;
}

// Displays both text and sticker messages correctly
function displayMessage(msgId, message) {
    const msgGroup = document.createElement('div');
    msgGroup.className = 'message-group';
    msgGroup.id = msgId;

    const msgContent = document.createElement('div');
    msgContent.className = 'message-content';

    if (message.type === 'sticker') {
        msgContent.classList.add('sticker');
        const stickerImg = document.createElement('img');
        stickerImg.src = message.content;
        stickerImg.className = 'sticker-in-message';
        msgContent.appendChild(stickerImg);
    } else {
        const msgText = document.createElement('p');
        msgText.className = 'message-text';
        msgText.textContent = message.content;
        msgContent.appendChild(msgText);
    }

    const msgTime = document.createElement('p');
    msgTime.className = 'message-time';
    msgTime.textContent = new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    msgContent.appendChild(msgTime);

    if (message.senderId === userId) {
        msgGroup.classList.add('sent');
    } else {
        msgGroup.classList.add('received');
        const avatar = getUserAvatar(message.senderId, message.username);
        msgGroup.appendChild(avatar);
    }

    msgGroup.appendChild(msgContent);
    chatMessagesDiv.appendChild(msgGroup);
    // FIX: Corrected variable name for auto-scrolling
    chatMessagesDiv.scrollTop = chatMessagesDiv.scrollHeight; 

    // Set timer for message to disappear
    setTimeout(() => {
        const elToRemove = document.getElementById(msgId);
        if (elToRemove) {
            elToRemove.style.transition = 'opacity 0.5s ease';
            elToRemove.style.opacity = '0';
            setTimeout(() => elToRemove.remove(), 500);
        }
    }, 60000);
}

function updatePresenceUI() {
    userPresenceDiv.innerHTML = '';
    const userCount = Object.keys(chatUsers).length;
    const presenceEl = document.createElement('div');
    presenceEl.className = 'presence-indicator';
    presenceEl.textContent = `${userCount} Users Online`;
    userPresenceDiv.appendChild(presenceEl);
}

leaveChatBtn.addEventListener('click', () => {
    if (chatRoomId) {
        // Wait for the cleanup to finish before reloading, otherwise the reload can cancel it
        cleanupSession(chatRoomId, Object.keys(chatUsers))
            .catch(err => console.warn(err))
            .finally(() => window.location.reload());
    }
});

//
// STEP 8: INITIALIZE THE APP
//
initializeStickerPanel();
cleanupStaleData();
setInterval(cleanupStaleData, STALE_MS);

// Live count of people currently waiting in the lobby
(function showWaitingCount() {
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
})();
