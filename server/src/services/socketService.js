/**
 * Socket.IO Service — Real-time Seat Updates (Section 6)
 *
 * Manages the Socket.IO server instance and provides helper functions
 * to emit seat-update events to all clients watching a specific show.
 *
 * Room architecture:
 *   Each show gets its own Socket.IO "room": show:{showId}
 *
 *   When a user opens the seat map for show #42, they join room "show:42".
 *   When anyone locks, books, or releases a seat for show #42,
 *   we emit to "show:42" — every user viewing that show sees it instantly.
 *
 * Why rooms instead of broadcasting to everyone?
 *   If there are 100 concurrent shows, broadcasting to all clients would
 *   send irrelevant updates. Rooms ensure each client only gets updates
 *   for the show they're currently viewing (efficient, targeted push).
 *
 * Usage in your API controllers/services:
 *   import { emitSeatUpdate } from './socketService.js';
 *   emitSeatUpdate(showId, seatId, 'locked', userId);
 *
 * Client-side (React) example:
 *   const socket = io('http://localhost:5001');
 *   socket.emit('join-show', { showId: 42 });
 *   socket.on('seat-update', ({ seatId, status }) => {
 *     updateSeatColor(seatId, status); // grey=locked, red=booked, green=available
 *   });
 */

import { sockets } from '../config/observability.js';
let ioInstance = null;

/**
 * Initialize the Socket.IO server and attach event handlers.
 *
 * @param {import('socket.io').Server} io - Socket.IO Server instance
 */
export const initSocket = (io) => {
  ioInstance = io;

  io.on('connection', (socket) => {
    sockets.inc();
    console.log(`🔌 [Socket.IO] Client connected: ${socket.id}`);

    // ── Client joins a show's seat map room ──
    // Emitted by the frontend when user navigates to a show's booking page
    socket.on('join-show', (payload) => {
      const showId = Number(payload?.showId);
      if (!Number.isSafeInteger(showId) || showId <= 0) return;

      const room = `show:${showId}`;
      socket.join(room);
      console.log(`   ↳ Socket ${socket.id} joined room: ${room}`);

      // Confirm the join back to the client
      socket.emit('joined', { room, showId });
    });

    // ── Client leaves a show's room ──
    // Emitted when user navigates away from the booking page
    socket.on('leave-show', (payload) => {
      const showId = Number(payload?.showId);
      if (!Number.isSafeInteger(showId) || showId <= 0) return;

      const room = `show:${showId}`;
      socket.leave(room);
      console.log(`   ↳ Socket ${socket.id} left room: ${room}`);
    });

    // ── Handle disconnection ──
    socket.on('disconnect', (reason) => {
      sockets.dec();
      console.log(`🔌 [Socket.IO] Client disconnected: ${socket.id} (reason: ${reason})`);
    });

    // ── Ping/Pong for connection health check ──
    socket.on('ping', () => {
      socket.emit('pong', { time: Date.now() });
    });
  });

  console.log('✅ [Socket.IO] Server initialized');
};

/**
 * Emit a seat status update to all clients watching a show.
 *
 * Called by booking/seat services whenever a seat's status changes:
 *   • 'locked'    → User A locked the seat (shows as grey to others)
 *   • 'booked'    → Seat confirmed/paid (shows as red to others)
 *   • 'available' → Seat released (shows as green to others)
 *
 * @param {number|string} showId     - The show ID (used for room name)
 * @param {number|string} seatId     - The show_seat ID that changed
 * @param {'locked'|'booked'|'available'} status - New status
 * @param {string} [lockedByUserId]  - Who locked it (for optimistic UI)
 */
export const emitSeatUpdate = (showId, seatId, status, lockedByUserId = null) => {
  if (!ioInstance) {
    console.warn('⚠️  [Socket.IO] emitSeatUpdate called before io was initialized');
    return;
  }

  const room = `show:${showId}`;
  const payload = {
    seatId,
    status, // 'locked' | 'booked' | 'available'
    showId,

    updatedAt: new Date().toISOString(),
  };

  ioInstance.to(room).emit('seat-update', payload);

  console.log(`📡 [Socket.IO] Emitted seat-update → room ${room}: seat ${seatId} → ${status}`);
};

/**
 * Get the raw Socket.IO server instance (for advanced use).
 * @returns {import('socket.io').Server|null}
 */
export const getIo = () => ioInstance;
