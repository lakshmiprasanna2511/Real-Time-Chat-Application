// ----------------------------------------------------
// AetherChat Frontend Logic & WebSockets Integration
// ----------------------------------------------------

// State Variables
let currentUser = null;
let activeTarget = null; // { id: 'general', type: 'room' } or { id: 'username', type: 'user' }
let socket = null;
let roomsList = [];
let onlineUsers = [];
let messagesList = [];
let typingStates = {}; // key: room_id or user_id -> set of users typing
let unreadCounts = {}; // key: room_id or user_id -> count
let attachedFile = null; // { name, size, type, data } Base64
let typingTimeout = null;

// DOM Elements
const authScreen = document.getElementById('auth-screen');
const chatScreen = document.getElementById('chat-screen');
const tabLogin = document.getElementById('tab-login');
const tabRegister = document.getElementById('tab-register');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const authErrorMsg = document.getElementById('auth-error-msg');
const errorText = document.getElementById('error-text');

const welcomePane = document.getElementById('welcome-pane');
const chatPane = document.getElementById('chat-pane');
const currentUserName = document.getElementById('current-user-name');
const currentUserAvatar = document.getElementById('current-user-avatar');
const statusDropdown = document.getElementById('status-dropdown');
const currentStatusDot = document.getElementById('current-status-dot');
const roomsListEl = document.getElementById('rooms-list');
const usersListEl = document.getElementById('users-list');
const btnAddRoom = document.getElementById('btn-add-room');
const btnLogout = document.getElementById('btn-logout');

const chatHeaderTitle = document.getElementById('chat-header-title');
const chatHeaderSubtext = document.getElementById('chat-header-subtext');
const chatHeaderAvatar = document.getElementById('chat-header-avatar');
const searchChatInput = document.getElementById('search-chat-input');
const messagesContainer = document.getElementById('messages-container');
const typingIndicatorBar = document.getElementById('typing-indicator-bar');

const filePreviewBanner = document.getElementById('file-preview-banner');
const filePreviewName = document.getElementById('file-preview-name');
const filePreviewSize = document.getElementById('file-preview-size');
const btnCancelFile = document.getElementById('btn-cancel-file');

const chatForm = document.getElementById('chat-form');
const messageTextInput = document.getElementById('message-text-input');
const fileInput = document.getElementById('file-input');
const btnAttachFile = document.getElementById('btn-attach-file');
const btnEmojiDrawer = document.getElementById('btn-emoji-drawer');
const emojiDrawer = document.getElementById('emoji-drawer');

const dialogOverlay = document.getElementById('dialog-overlay');
const roomNameInput = document.getElementById('room-name-input');
const btnDialogCancel = document.getElementById('btn-dialog-cancel');
const btnDialogSubmit = document.getElementById('btn-dialog-submit');

const toastContainer = document.getElementById('toast-container');

// Synthesize a premium retro-modern ping chime using Web Audio API
function playNotificationSound() {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'sine';
    // Arpeggiated high chime: E6 then G6/A6
    osc.frequency.setValueAtTime(1318.51, audioCtx.currentTime); // E6
    osc.frequency.setValueAtTime(1760.00, audioCtx.currentTime + 0.08); // A6

    gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start();
    osc.stop(audioCtx.currentTime + 0.4);
  } catch (e) {
    console.warn('AudioContext playback blocked/unsupported:', e);
  }
}

// ----------------------------------------------------
// AUTHENTICATION FLOW
// ----------------------------------------------------

// Tab switching
tabLogin.addEventListener('click', () => {
  tabLogin.classList.add('active');
  tabRegister.classList.remove('active');
  loginForm.classList.add('active');
  registerForm.classList.remove('active');
  authErrorMsg.classList.add('hidden');
});

tabRegister.addEventListener('click', () => {
  tabRegister.classList.add('active');
  tabLogin.classList.remove('active');
  registerForm.classList.add('active');
  loginForm.classList.add('active'); // toggle active classes
  loginForm.classList.remove('active');
  authErrorMsg.classList.add('hidden');
});

// Handle Login Form
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('login-username').value;
  const password = document.getElementById('login-password').value;

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Authentication failed');
    }
    loginSuccess(data);
  } catch (err) {
    showAuthError(err.message);
  }
});

// Handle Register Form
registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('register-username').value;
  const password = document.getElementById('register-password').value;
  const avatar = document.querySelector('input[name="avatar-select"]:checked').value;

  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, avatar })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Registration failed');
    }
    loginSuccess(data);
  } catch (err) {
    showAuthError(err.message);
  }
});

function showAuthError(msg) {
  errorText.textContent = msg;
  authErrorMsg.classList.remove('hidden');
}

function loginSuccess(user) {
  currentUser = user;
  sessionStorage.setItem('chat_user', JSON.stringify(user));
  
  // Set UI Details
  currentUserName.textContent = user.username;
  currentUserAvatar.className = `user-avatar ${user.avatar}`;
  // Set matching icon inside avatar
  currentUserAvatar.innerHTML = getAvatarIconHTML(user.avatar);

  // Transition UI
  authScreen.classList.add('hidden');
  chatScreen.classList.remove('chat-container', 'hidden');
  chatScreen.classList.add('chat-container'); // ensure layout class matches

  // Initialize Socket connection
  initializeSocket();
}

// Check existing session
window.addEventListener('DOMContentLoaded', () => {
  const cached = sessionStorage.getItem('chat_user');
  if (cached) {
    loginSuccess(JSON.parse(cached));
  }
});

// Logout
btnLogout.addEventListener('click', () => {
  sessionStorage.removeItem('chat_user');
  if (socket) {
    socket.disconnect();
  }
  currentUser = null;
  activeTarget = null;
  messagesList = [];
  unreadCounts = {};
  
  // Transition back
  chatScreen.classList.add('hidden');
  authScreen.classList.remove('hidden');
  document.getElementById('login-username').value = '';
  document.getElementById('login-password').value = '';
  document.getElementById('register-username').value = '';
  document.getElementById('register-password').value = '';
});

// Helper for avatar icons mapping
function getAvatarIconHTML(avatarName) {
  switch (avatarName) {
    case 'avatar1': return '<span class="material-symbols-rounded">sentiment_satisfied</span>';
    case 'avatar2': return '<span class="material-symbols-rounded">sentiment_very_satisfied</span>';
    case 'avatar3': return '<span class="material-symbols-rounded">support_agent</span>';
    case 'avatar4': return '<span class="material-symbols-rounded">sports_esports</span>';
    case 'avatar5': return '<span class="material-symbols-rounded">palette</span>';
    case 'avatar6': return '<span class="material-symbols-rounded">rocket_launch</span>';
    default: return '<span class="material-symbols-rounded">person</span>';
  }
}

// ----------------------------------------------------
// SOCKETS & EVENT HANDLERS
// ----------------------------------------------------
function initializeSocket() {
  socket = io();

  // Send authentication event
  socket.emit('auth', { username: currentUser.username });

  socket.on('auth:success', ({ rooms, onlineUsers: initialUsers }) => {
    roomsList = rooms;
    
    // Normalize users to lower
    onlineUsers = initialUsers.filter(u => u.username.toLowerCase() !== currentUser.username.toLowerCase());
    
    renderSidebar();
    
    // Auto-select general room if no target
    if (!activeTarget) {
      selectTarget('general', 'room');
    }

    // Request full message history
    socket.emit('chat:get_history');
  });

  socket.on('auth:error', (err) => {
    console.error('Socket Auth Error:', err);
    btnLogout.click();
  });

  // History sync
  socket.on('chat:history', (history) => {
    messagesList = history;
    renderMessages();
  });

  // Message dispatcher
  socket.on('chat:receive_message', (message) => {
    messagesList.push(message);
    
    const isTargetRoom = activeTarget && activeTarget.type === 'room' && message.recipient === activeTarget.id;
    const isTargetDM = activeTarget && activeTarget.type === 'user' && 
      (message.sender.toLowerCase() === activeTarget.id.toLowerCase() || 
       (message.recipient.toLowerCase() === activeTarget.id.toLowerCase() && message.sender.toLowerCase() === currentUser.username.toLowerCase()));

    if (isTargetRoom || isTargetDM) {
      appendSingleMessage(message);
      scrollToBottom();
    } else {
      // Trigger notification unread count
      const sourceId = message.isPrivate ? message.sender : message.recipient;
      unreadCounts[sourceId] = (unreadCounts[sourceId] || 0) + 1;
      
      // Update UI Badge
      renderSidebar();
      
      // Create visual toast & ping sound
      playNotificationSound();
      showToast(message);
    }
  });

  // User presence handler
  socket.on('user:presence', (data) => {
    if (data.username.toLowerCase() === currentUser.username.toLowerCase()) return;

    const lowerName = data.username.toLowerCase();
    const existing = onlineUsers.find(u => u.username.toLowerCase() === lowerName);

    if (data.status === 'offline') {
      onlineUsers = onlineUsers.filter(u => u.username.toLowerCase() !== lowerName);
      // Remove typing indicators for this user
      removeTypingUser(lowerName);
    } else {
      if (existing) {
        existing.status = data.status;
      } else {
        onlineUsers.push({
          username: data.username,
          avatar: data.avatar,
          status: data.status
        });
      }
    }

    renderSidebar();
    
    // Update subtext if currently chatting in DM with this user
    if (activeTarget && activeTarget.type === 'user' && activeTarget.id.toLowerCase() === lowerName) {
      const activeUser = onlineUsers.find(u => u.username.toLowerCase() === lowerName);
      const statusText = activeUser ? activeUser.status : 'offline';
      chatHeaderSubtext.textContent = statusText.charAt(0).toUpperCase() + statusText.slice(1);
    }
  });

  // Room additions
  socket.on('room:new', (room) => {
    roomsList.push(room);
    renderSidebar();
    showSystemNotification(`Room #${room.name} was created by ${room.createdBy}`);
  });

  // Typing status sync
  socket.on('chat:typing_status', ({ sender, recipient, isPrivate, isTyping }) => {
    const sourceKey = isPrivate ? sender.toLowerCase() : recipient;
    
    if (!typingStates[sourceKey]) {
      typingStates[sourceKey] = new Set();
    }

    if (isTyping) {
      typingStates[sourceKey].add(sender);
    } else {
      typingStates[sourceKey].delete(sender);
    }

    updateTypingIndicators();
  });
}

// ----------------------------------------------------
// UI RENDERING & WORKSPACE CONTROL
// ----------------------------------------------------

// Render sidebar rooms and users list
function renderSidebar() {
  // Rooms
  roomsListEl.innerHTML = '';
  roomsList.forEach(room => {
    const unread = unreadCounts[room.id] || 0;
    const isActive = activeTarget && activeTarget.type === 'room' && activeTarget.id === room.id;
    
    const div = document.createElement('div');
    div.className = `list-item ${isActive ? 'active' : ''}`;
    div.innerHTML = `
      <div class="item-left">
        <div class="item-icon-tag">#</div>
        <span class="item-name">${escapeHTML(room.name)}</span>
      </div>
      ${unread > 0 ? `<span class="unread-badge">${unread}</span>` : ''}
    `;
    div.addEventListener('click', () => selectTarget(room.id, 'room'));
    roomsListEl.appendChild(div);
  });

  // DM Users
  usersListEl.innerHTML = '';
  onlineUsers.forEach(user => {
    const unread = unreadCounts[user.username] || 0;
    const isActive = activeTarget && activeTarget.type === 'user' && activeTarget.id.toLowerCase() === user.username.toLowerCase();
    
    const div = document.createElement('div');
    div.className = `list-item ${isActive ? 'active' : ''}`;
    div.innerHTML = `
      <div class="item-left">
        <div class="item-avatar ${user.avatar}">
          ${getAvatarIconHTML(user.avatar)}
          <div class="presence-badge status-indicator ${user.status}"></div>
        </div>
        <span class="item-name">${escapeHTML(user.username)}</span>
      </div>
      ${unread > 0 ? `<span class="unread-badge">${unread}</span>` : ''}
    `;
    div.addEventListener('click', () => selectTarget(user.username, 'user'));
    usersListEl.appendChild(div);
  });
}

// Select active chat target
function selectTarget(id, type) {
  activeTarget = { id, type };
  unreadCounts[id] = 0; // Clear unread on select

  welcomePane.classList.add('hidden');
  chatPane.classList.remove('hidden');

  // Cancel file attachments when switching targets
  clearFileAttachment();
  messageTextInput.value = '';
  searchChatInput.value = '';

  // Setup header
  if (type === 'room') {
    const room = roomsList.find(r => r.id === id);
    chatHeaderTitle.textContent = `# ${room ? room.name : id}`;
    chatHeaderSubtext.textContent = 'Public chat room';
    chatHeaderAvatar.className = 'chat-avatar-circle avatar-6';
    chatHeaderAvatar.innerHTML = '<span class="material-symbols-rounded">forum</span>';
  } else {
    const user = onlineUsers.find(u => u.username.toLowerCase() === id.toLowerCase());
    chatHeaderTitle.textContent = id;
    const statusText = user ? user.status : 'offline';
    chatHeaderSubtext.textContent = statusText.charAt(0).toUpperCase() + statusText.slice(1);
    
    const avatarClass = user ? user.avatar : 'avatar-1';
    chatHeaderAvatar.className = `chat-avatar-circle ${avatarClass}`;
    chatHeaderAvatar.innerHTML = getAvatarIconHTML(avatarClass);
  }

  renderSidebar();
  renderMessages();
  updateTypingIndicators();
}

// Render message array
function renderMessages() {
  messagesContainer.innerHTML = '';
  if (!activeTarget) return;

  const searchQuery = searchChatInput.value.toLowerCase().trim();

  // Filter messages belonging to active panel
  let filtered = messagesList.filter(msg => {
    if (activeTarget.type === 'room') {
      return msg.recipient === activeTarget.id;
    } else {
      const activeUserLower = activeTarget.id.toLowerCase();
      const senderLower = msg.sender.toLowerCase();
      const recipientLower = msg.recipient.toLowerCase();
      const currentLower = currentUser.username.toLowerCase();
      
      return (senderLower === activeUserLower && recipientLower === currentLower) ||
             (senderLower === currentLower && recipientLower === activeUserLower);
    }
  });

  // Filter by search query if applicable
  if (searchQuery) {
    filtered = filtered.filter(msg => {
      if (msg.type === 'text') {
        return msg.content.toLowerCase().includes(searchQuery);
      } else if (msg.type === 'file') {
        return msg.fileName.toLowerCase().includes(searchQuery);
      }
      return false;
    });
  }

  if (filtered.length === 0) {
    messagesContainer.innerHTML = `
      <div class="msg-system">
        ${searchQuery ? 'No matching messages found.' : 'No messages here yet. Say hello!'}
      </div>
    `;
    return;
  }

  filtered.forEach(msg => appendSingleMessage(msg));
  scrollToBottom();
}

// Construct message bubble DOM
function appendSingleMessage(msg) {
  const isOutgoing = msg.sender.toLowerCase() === currentUser.username.toLowerCase();
  
  // Find sender avatar
  let avatarClass = 'avatar-1';
  if (isOutgoing) {
    avatarClass = currentUser.avatar;
  } else {
    const senderObj = onlineUsers.find(u => u.username.toLowerCase() === msg.sender.toLowerCase());
    if (senderObj) avatarClass = senderObj.avatar;
  }

  const div = document.createElement('div');
  div.className = `message-bubble ${isOutgoing ? 'outgoing' : 'incoming'}`;
  
  const formattedTime = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // Escape text message content
  let bodyHTML = '';
  if (msg.type === 'text') {
    bodyHTML = `<p>${escapeHTML(msg.content)}</p>`;
  } else if (msg.type === 'file') {
    const isImage = msg.fileType && msg.fileType.startsWith('image/');
    const fileSizeStr = formatBytes(msg.fileSize);
    
    if (isImage) {
      bodyHTML = `
        <div class="msg-content-wrapper">
          <img src="${msg.content}" class="image-attachment-preview" alt="${escapeHTML(msg.fileName)}" onclick="window.open('${msg.content}', '_blank')">
          <span class="attachment-name" style="font-size:0.75rem; margin-top:4px;">${escapeHTML(msg.fileName)} (${fileSizeStr})</span>
        </div>
      `;
    } else {
      bodyHTML = `
        <div class="attachment-card">
          <span class="material-symbols-rounded attachment-icon">description</span>
          <div class="attachment-info">
            <span class="attachment-name">${escapeHTML(msg.fileName)}</span>
            <span class="attachment-size">${fileSizeStr}</span>
          </div>
          <a href="${msg.content}" download="${escapeHTML(msg.fileName)}" class="btn-download-attachment" title="Download">
            <span class="material-symbols-rounded">download</span>
          </a>
        </div>
      `;
    }
  }

  div.innerHTML = `
    <div class="msg-avatar ${avatarClass}">
      ${getAvatarIconHTML(avatarClass)}
    </div>
    <div class="msg-content-wrapper">
      <div class="msg-meta">
        <span class="msg-sender">${escapeHTML(msg.sender)}</span>
        <span class="msg-time">${formattedTime}</span>
      </div>
      <div class="msg-bubble-box">
        ${bodyHTML}
      </div>
    </div>
  `;

  messagesContainer.appendChild(div);
}

// ----------------------------------------------------
// TYPING INDICATORS & SEARCH HANDLERS
// ----------------------------------------------------

// Debounced typing events
messageTextInput.addEventListener('input', () => {
  if (!socket || !activeTarget) return;

  socket.emit('chat:typing', {
    recipient: activeTarget.id,
    isPrivate: activeTarget.type === 'user',
    isTyping: true
  });

  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(() => {
    socket.emit('chat:typing', {
      recipient: activeTarget.id,
      isPrivate: activeTarget.type === 'user',
      isTyping: false
    });
  }, 2000);
});

// Clean status list on user disconnect
function removeTypingUser(username) {
  Object.keys(typingStates).forEach(key => {
    typingStates[key].delete(username);
  });
  updateTypingIndicators();
}

function updateTypingIndicators() {
  if (!activeTarget) return;

  const currentKey = activeTarget.type === 'user' ? activeTarget.id.toLowerCase() : activeTarget.id;
  const typers = typingStates[currentKey];

  if (typers && typers.size > 0) {
    const list = Array.from(typers);
    let text = '';
    if (list.length === 1) {
      text = `${list[0]} is typing`;
    } else if (list.length === 2) {
      text = `${list[0]} and ${list[1]} are typing`;
    } else {
      text = 'Multiple users are typing';
    }

    typingIndicatorBar.innerHTML = `
      <span>${escapeHTML(text)}</span>
      <div class="typing-dots">
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
      </div>
    `;
    typingIndicatorBar.classList.remove('hidden');
  } else {
    typingIndicatorBar.classList.add('hidden');
    typingIndicatorBar.innerHTML = '';
  }
}

// Chat search input
searchChatInput.addEventListener('input', () => {
  renderMessages();
});

// ----------------------------------------------------
// FILE SHARING WORKFLOW
// ----------------------------------------------------
btnAttachFile.addEventListener('click', () => {
  fileInput.click();
});

fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  // 8MB max local size safety limit
  if (file.size > 8 * 1024 * 1024) {
    alert('File size exceeds the 8MB limit for local socket uploads.');
    fileInput.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = function(evt) {
    attachedFile = {
      name: file.name,
      size: file.size,
      type: file.type,
      data: evt.target.result // Base64 Data URL
    };

    // Show Preview Banner
    filePreviewName.textContent = file.name;
    filePreviewSize.textContent = formatBytes(file.size);
    filePreviewBanner.classList.remove('hidden');
  };
  reader.readAsDataURL(file);
});

btnCancelFile.addEventListener('click', () => {
  clearFileAttachment();
});

function clearFileAttachment() {
  attachedFile = null;
  fileInput.value = '';
  filePreviewBanner.classList.add('hidden');
}

// ----------------------------------------------------
// FORM SUBMISSION & MESSAGE SENDING
// ----------------------------------------------------
chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!socket || !activeTarget) return;

  const text = messageTextInput.value.trim();
  if (!text && !attachedFile) return;

  // Clear typing timeout immediately on send
  clearTimeout(typingTimeout);
  socket.emit('chat:typing', {
    recipient: activeTarget.id,
    isPrivate: activeTarget.type === 'user',
    isTyping: false
  });

  const isPrivate = activeTarget.type === 'user';

  if (attachedFile) {
    // Send file attachment
    socket.emit('chat:send_message', {
      recipient: activeTarget.id,
      isPrivate,
      type: 'file',
      content: attachedFile.data,
      fileName: attachedFile.name,
      fileType: attachedFile.type,
      fileSize: attachedFile.size
    });
    clearFileAttachment();
  }

  if (text) {
    // Send text message
    socket.emit('chat:send_message', {
      recipient: activeTarget.id,
      isPrivate,
      type: 'text',
      content: text
    });
    messageTextInput.value = '';
  }
});

// Status Dropdown selector change
statusDropdown.addEventListener('change', (e) => {
  const status = e.target.value;
  currentStatusDot.className = `status-indicator ${status}`;
  
  if (socket) {
    socket.emit('user:set_status', status);
  }
});

// ----------------------------------------------------
// CREATE ROOM DIALOG FLOW
// ----------------------------------------------------
btnAddRoom.addEventListener('click', () => {
  dialogOverlay.classList.remove('hidden');
  roomNameInput.focus();
});

btnDialogCancel.addEventListener('click', () => {
  dialogOverlay.classList.add('hidden');
  roomNameInput.value = '';
});

btnDialogSubmit.addEventListener('click', () => {
  const name = roomNameInput.value.trim();
  if (!name) return;

  if (socket) {
    socket.emit('room:create', { name });
  }
  
  dialogOverlay.classList.add('hidden');
  roomNameInput.value = '';
});

// ----------------------------------------------------
// EMOJI DRAWER FLOW
// ----------------------------------------------------
btnEmojiDrawer.addEventListener('click', (e) => {
  e.stopPropagation();
  emojiDrawer.classList.toggle('hidden');
});

// Click outside closes drawer
document.addEventListener('click', () => {
  emojiDrawer.classList.add('hidden');
});

emojiDrawer.addEventListener('click', (e) => {
  e.stopPropagation(); // prevent closure
});

// Select Emojis
emojiDrawer.querySelectorAll('.emoji-list span').forEach(span => {
  span.addEventListener('click', () => {
    messageTextInput.value += span.textContent;
    messageTextInput.focus();
    emojiDrawer.classList.add('hidden');
  });
});

// ----------------------------------------------------
// NOTIFICATION & UTILITY HELPERS
// ----------------------------------------------------

// Show system alert in message log
function showSystemNotification(text) {
  const div = document.createElement('div');
  div.className = 'msg-system';
  div.textContent = text;
  messagesContainer.appendChild(div);
  scrollToBottom();
}

// Show Toast popup for inactive room/DM arrivals
function showToast(msg) {
  const isDM = msg.isPrivate;
  const title = isDM ? `Direct Message from ${msg.sender}` : `New message in #${msg.recipient}`;
  const displayMsg = msg.type === 'file' ? `📁 Shared a file: ${msg.fileName}` : msg.content;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `
    <span class="material-symbols-rounded toast-icon">${isDM ? 'chat_bubble' : 'tag'}</span>
    <div class="toast-content">
      <span class="toast-title">${escapeHTML(title)}</span>
      <span class="toast-message">${escapeHTML(truncateString(displayMsg, 40))}</span>
    </div>
  `;
  
  // Click toast opens target channel
  toast.addEventListener('click', () => {
    selectTarget(isDM ? msg.sender : msg.recipient, isDM ? 'user' : 'room');
    toast.classList.add('removing');
    setTimeout(() => toast.remove(), 250);
  });

  toastContainer.appendChild(toast);

  // Auto remove toast after 4s
  setTimeout(() => {
    if (toast.parentNode) {
      toast.classList.add('removing');
      setTimeout(() => toast.remove(), 250);
    }
  }, 4000);
}

// Scrollers
function scrollToBottom() {
  messagesContainer.scrollTop = messagesContainer.scrollHeight;
}


// HTML Escapers
function escapeHTML(str) {
  if (!str) return '';
  return str.replace(/[&<>'"]/g, 
    tag => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag)
  );
}

// Format bytes
function formatBytes(bytes, decimals = 2) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

// Truncate strings
function truncateString(str, num) {
  if (str.length <= num) return str;
  return str.slice(0, num) + '...';
}
