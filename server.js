import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import crypto from 'crypto';
import db from './db.js';

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  maxHttpBufferSize: 1e7 // Increase payload limit to 10MB to support file uploads via WS/Base64
});

const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(process.cwd(), 'public')));

// Hash password with SHA-256 (simple and standard without native compile deps)
function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// REST API for registration and login
app.post('/api/auth/register', (req, res) => {
  const { username, password, avatar } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  const cleanUsername = username.trim();
  if (cleanUsername.length < 3 || cleanUsername.length > 20) {
    return res.status(400).json({ error: 'Username must be between 3 and 20 characters' });
  }

  if (db.getUser(cleanUsername)) {
    return res.status(400).json({ error: 'Username is already taken' });
  }

  const passwordHash = hashPassword(password);
  const user = db.createUser(cleanUsername, passwordHash, avatar || 'avatar1');
  
  if (!user) {
    return res.status(500).json({ error: 'Failed to create user' });
  }

  res.status(201).json({ username: user.username, avatar: user.avatar });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  const user = db.getUser(username);
  if (!user) {
    return res.status(400).json({ error: 'Invalid username or password' });
  }

  const passwordHash = hashPassword(password);
  if (user.passwordHash !== passwordHash) {
    return res.status(400).json({ error: 'Invalid username or password' });
  }

  res.json({ username: user.username, avatar: user.avatar });
});

// Map of online users: username (lowercased) -> { username, avatar, status, socketIds: Set }
const onlineUsers = new Map();

io.on('connection', (socket) => {
  let authenticatedUser = null;

  socket.on('auth', ({ username }) => {
    if (!username) return;

    const dbUser = db.getUser(username);
    if (!dbUser) {
      socket.emit('auth:error', 'Authentication failed');
      return;
    }

    authenticatedUser = dbUser.username;
    const lowerUsername = authenticatedUser.toLowerCase();

    // Setup active tracking
    if (!onlineUsers.has(lowerUsername)) {
      onlineUsers.set(lowerUsername, {
        username: dbUser.username,
        avatar: dbUser.avatar,
        status: 'online',
        socketIds: new Set()
      });
    }

    onlineUsers.get(lowerUsername).socketIds.add(socket.id);
    socket.join(`user:${lowerUsername}`);

    // Join all existing rooms automatically in Socket.io
    const rooms = db.getRooms();
    rooms.forEach(room => {
      socket.join(`room:${room.id}`);
    });

    // Notify user of successful auth and send initial state
    socket.emit('auth:success', {
      username: dbUser.username,
      avatar: dbUser.avatar,
      rooms: db.getRooms(),
      // Send active users list
      onlineUsers: Array.from(onlineUsers.entries()).map(([_, info]) => ({
        username: info.username,
        avatar: info.avatar,
        status: info.status
      }))
    });

    // Broadcast presence update
    io.emit('user:presence', {
      username: dbUser.username,
      avatar: dbUser.avatar,
      status: onlineUsers.get(lowerUsername).status,
      event: 'connected'
    });
  });

  // Client requests messages history
  socket.on('chat:get_history', () => {
    if (!authenticatedUser) return;
    const lowerUser = authenticatedUser.toLowerCase();
    
    // Filter messages for privacy:
    // Either message is public (recipient is a room like 'general')
    // OR message is private and sender or recipient is current user
    const rooms = db.getRooms().map(r => r.id);
    const history = db.getMessages().filter(msg => {
      if (rooms.includes(msg.recipient)) {
        return true;
      }
      return msg.sender.toLowerCase() === lowerUser || msg.recipient.toLowerCase() === lowerUser;
    });

    socket.emit('chat:history', history);
  });

  // Client changes status
  socket.on('user:set_status', (status) => {
    if (!authenticatedUser) return;
    const lowerUser = authenticatedUser.toLowerCase();
    const userSession = onlineUsers.get(lowerUser);
    
    if (userSession) {
      userSession.status = status; // 'online', 'away', 'dnd'
      io.emit('user:presence', {
        username: userSession.username,
        avatar: userSession.avatar,
        status: status,
        event: 'status_change'
      });
    }
  });

  // Sending message
  socket.on('chat:send_message', (msg) => {
    if (!authenticatedUser) return;

    const savedMsg = db.addMessage({
      sender: authenticatedUser,
      recipient: msg.recipient,
      isPrivate: msg.isPrivate,
      type: msg.type || 'text',
      content: msg.content,
      fileName: msg.fileName,
      fileType: msg.fileType,
      fileSize: msg.fileSize
    });

    if (msg.isPrivate) {
      const recipientLower = msg.recipient.toLowerCase();
      // Send to recipient's rooms/sockets
      io.to(`user:${recipientLower}`).emit('chat:receive_message', savedMsg);
      // Send back to all of sender's sockets (in case they have multiple windows open)
      io.to(`user:${authenticatedUser.toLowerCase()}`).emit('chat:receive_message', savedMsg);
    } else {
      // Send to room channel
      io.to(`room:${msg.recipient}`).emit('chat:receive_message', savedMsg);
    }

  });

  // Typing indicator
  socket.on('chat:typing', ({ recipient, isPrivate, isTyping }) => {
    if (!authenticatedUser) return;
    const payload = {
      sender: authenticatedUser,
      recipient,
      isPrivate,
      isTyping
    };

    if (isPrivate) {
      io.to(`user:${recipient.toLowerCase()}`).emit('chat:typing_status', payload);
    } else {
      // Send to the room except the sender
      socket.to(`room:${recipient}`).emit('chat:typing_status', payload);
    }
  });

  // Room creation
  socket.on('room:create', ({ name }) => {
    if (!authenticatedUser || !name) return;
    
    const newRoom = db.createRoom(name, authenticatedUser);
    if (newRoom) {
      // Join all currently connected clients' sockets to the new room room
      io.sockets.sockets.forEach(s => {
        s.join(`room:${newRoom.id}`);
      });
      // Broadcast new room list
      io.emit('room:new', newRoom);
    } else {
      socket.emit('room:error', 'Room name already exists or is invalid');
    }
  });

  socket.on('disconnect', () => {
    if (!authenticatedUser) return;
    const lowerUser = authenticatedUser.toLowerCase();
    const userSession = onlineUsers.get(lowerUser);

    if (userSession) {
      userSession.socketIds.delete(socket.id);

      // If user has no more sockets open, set them to offline after a short delay
      // to avoid status flashing during browser reload
      if (userSession.socketIds.size === 0) {
        setTimeout(() => {
          // Re-verify they haven't reconnected in the meantime
          const currentSession = onlineUsers.get(lowerUser);
          if (currentSession && currentSession.socketIds.size === 0) {
            onlineUsers.delete(lowerUser);
            io.emit('user:presence', {
              username: userSession.username,
              avatar: userSession.avatar,
              status: 'offline',
              event: 'disconnected'
            });
          }
        }, 3000);
      }
    }
  });
});

httpServer.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
