import fs from 'fs';
import path from 'path';

class JSONDatabase {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = {
      users: {},
      rooms: [
        { id: 'general', name: 'General Chat', createdBy: 'system' },
        { id: 'gaming', name: 'Gaming Lounge', createdBy: 'system' },
        { id: 'dev', name: 'Coding & Tech', createdBy: 'system' }
      ],
      messages: []
    };
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const fileContent = fs.readFileSync(this.filePath, 'utf8');
        this.data = JSON.parse(fileContent);
        // Ensure standard rooms exist
        const requiredRooms = ['general', 'gaming', 'dev'];
        requiredRooms.forEach(id => {
          if (!this.data.rooms.find(r => r.id === id)) {
            let name = 'General Chat';
            if (id === 'gaming') name = 'Gaming Lounge';
            if (id === 'dev') name = 'Coding & Tech';
            this.data.rooms.push({ id, name, createdBy: 'system' });
          }
        });
      } else {
        this.save();
      }
    } catch (err) {
      console.error('Error loading database:', err);
    }
  }

  save() {
    try {
      // Write synchronously to avoid concurrent write issues for local scale
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      console.error('Error saving database:', err);
    }
  }

  // Users
  getUser(username) {
    const normalized = username.toLowerCase().trim();
    return this.data.users[normalized];
  }

  createUser(username, passwordHash, avatar) {
    const normalized = username.toLowerCase().trim();
    if (this.data.users[normalized]) {
      return null;
    }
    const user = {
      username: username.trim(),
      passwordHash,
      avatar,
      createdAt: new Date().toISOString()
    };
    this.data.users[normalized] = user;
    this.save();
    return user;
  }

  // Rooms
  getRooms() {
    return this.data.rooms;
  }

  createRoom(name, createdBy) {
    const id = name.toLowerCase().trim().replace(/[^a-z0-9_-]/g, '-');
    if (this.data.rooms.find(r => r.id === id)) {
      return null;
    }
    const room = {
      id,
      name: name.trim(),
      createdBy,
      createdAt: new Date().toISOString()
    };
    this.data.rooms.push(room);
    this.save();
    return room;
  }

  // Messages
  getMessages() {
    return this.data.messages;
  }

  addMessage(msg) {
    const message = {
      id: Math.random().toString(36).substring(2, 11),
      sender: msg.sender,
      recipient: msg.recipient, // Can be room id (e.g. 'general') or user (e.g. 'alice')
      isPrivate: !!msg.isPrivate,
      type: msg.type || 'text', // 'text' or 'file'
      content: msg.content,
      fileName: msg.fileName || null,
      fileType: msg.fileType || null,
      fileSize: msg.fileSize || null,
      timestamp: new Date().toISOString()
    };
    this.data.messages.push(message);
    this.save();
    return message;
  }
}

const dbPath = path.join(process.cwd(), 'database.json');
const db = new JSONDatabase(dbPath);

export default db;
