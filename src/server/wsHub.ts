import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { authenticateBearerToken, type AuthenticatedUser } from './authMiddleware.ts';

interface SocketMeta {
  ws: WebSocket;
  user: AuthenticatedUser;
  rooms: Set<string>;
  meetingSlug: string | null;
}

class WsHub {
  private sockets = new Set<SocketMeta>();
  private userSockets = new Map<number, Set<SocketMeta>>();
  private meetingRooms = new Map<string, Map<number, { userId: number; name: string; socket: SocketMeta; audioOn: boolean; videoOn: boolean; screenSharing: boolean }>>();

  attach(server: HttpServer) {
    const wss = new WebSocketServer({ server, path: '/ws' });

    wss.on('connection', (ws) => {
      let meta: SocketMeta | null = null;

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'auth' && typeof msg.token === 'string') {
            const user = await authenticateBearerToken(msg.token);
            if (!user || user.isSuspended) {
              ws.send(JSON.stringify({ type: 'auth:error', error: 'Unauthorized' }));
              ws.close();
              return;
            }
            meta = { ws, user, rooms: new Set(), meetingSlug: null };
            this.sockets.add(meta);
            if (!this.userSockets.has(user.id)) {
              this.userSockets.set(user.id, new Set());
            }
            this.userSockets.get(user.id)!.add(meta);

            ws.send(
              JSON.stringify({
                type: 'auth:ok',
                userId: user.id,
                onlineUserIds: Array.from(this.userSockets.keys()),
              })
            );
            this.broadcastAll({ type: 'presence:update', onlineUserIds: Array.from(this.userSockets.keys()) });
            return;
          }

          if (!meta) return;

          if (msg.type === 'room:subscribe' && typeof msg.roomKey === 'string') {
            meta.rooms.add(msg.roomKey);
            return;
          }

          if (msg.type === 'room:unsubscribe' && typeof msg.roomKey === 'string') {
            meta.rooms.delete(msg.roomKey);
            return;
          }

          // WebRTC Meeting Signaling
          if (msg.type === 'rtc:join' && typeof msg.meetingSlug === 'string') {
            const slug = msg.meetingSlug;
            meta.meetingSlug = slug;
            if (!this.meetingRooms.has(slug)) {
              this.meetingRooms.set(slug, new Map());
            }
            const room = this.meetingRooms.get(slug)!;
            const participant = {
              userId: meta.user.id,
              name: meta.user.profile?.fullName || meta.user.email,
              socket: meta,
              audioOn: msg.audioOn !== false,
              videoOn: msg.videoOn !== false,
              screenSharing: false,
            };
            room.set(meta.user.id, participant);

            const existingParticipants = Array.from(room.values())
              .filter((p) => p.userId !== meta!.user.id)
              .map((p) => ({
                userId: p.userId,
                name: p.name,
                audioOn: p.audioOn,
                videoOn: p.videoOn,
                screenSharing: p.screenSharing,
              }));

            meta.ws.send(
              JSON.stringify({
                type: 'rtc:peers',
                meetingSlug: slug,
                peers: existingParticipants,
              })
            );

            for (const p of room.values()) {
              if (p.userId !== meta.user.id && p.socket.ws.readyState === WebSocket.OPEN) {
                p.socket.ws.send(
                  JSON.stringify({
                    type: 'rtc:peer-joined',
                    meetingSlug: slug,
                    peer: {
                      userId: participant.userId,
                      name: participant.name,
                      audioOn: participant.audioOn,
                      videoOn: participant.videoOn,
                      screenSharing: participant.screenSharing,
                    },
                  })
                );
              }
            }
            return;
          }

          if (msg.type === 'rtc:leave' && meta.meetingSlug) {
            this.removeFromMeeting(meta);
            return;
          }

          if (msg.type === 'rtc:media-state' && meta.meetingSlug) {
            const room = this.meetingRooms.get(meta.meetingSlug);
            const self = room?.get(meta.user.id);
            if (room && self) {
              if (typeof msg.audioOn === 'boolean') self.audioOn = msg.audioOn;
              if (typeof msg.videoOn === 'boolean') self.videoOn = msg.videoOn;
              if (typeof msg.screenSharing === 'boolean') self.screenSharing = msg.screenSharing;
              for (const p of room.values()) {
                if (p.socket.ws.readyState === WebSocket.OPEN) {
                  p.socket.ws.send(
                    JSON.stringify({
                      type: 'rtc:media-state',
                      meetingSlug: meta.meetingSlug,
                      userId: meta.user.id,
                      audioOn: self.audioOn,
                      videoOn: self.videoOn,
                      screenSharing: self.screenSharing,
                    })
                  );
                }
              }
            }
            return;
          }

          if (
            (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice-candidate') &&
            meta.meetingSlug &&
            typeof msg.targetUserId === 'number'
          ) {
            const room = this.meetingRooms.get(meta.meetingSlug);
            const target = room?.get(msg.targetUserId);
            if (target && target.socket.ws.readyState === WebSocket.OPEN) {
              target.socket.ws.send(
                JSON.stringify({
                  type: msg.type,
                  meetingSlug: meta.meetingSlug,
                  fromUserId: meta.user.id,
                  fromName: meta.user.profile?.fullName || meta.user.email,
                  sdp: msg.sdp,
                  candidate: msg.candidate,
                })
              );
            }
          }
        } catch {
          // ignore malformed messages
        }
      });

      ws.on('close', () => {
        if (!meta) return;
        this.removeFromMeeting(meta);
        this.sockets.delete(meta);
        const set = this.userSockets.get(meta.user.id);
        if (set) {
          set.delete(meta);
          if (set.size === 0) {
            this.userSockets.delete(meta.user.id);
          }
        }
        this.broadcastAll({ type: 'presence:update', onlineUserIds: Array.from(this.userSockets.keys()) });
      });
    });
  }

  private removeFromMeeting(meta: SocketMeta) {
    if (!meta.meetingSlug) return;
    const slug = meta.meetingSlug;
    const room = this.meetingRooms.get(slug);
    if (room) {
      room.delete(meta.user.id);
      for (const p of room.values()) {
        if (p.socket.ws.readyState === WebSocket.OPEN) {
          p.socket.ws.send(
            JSON.stringify({
              type: 'rtc:peer-left',
              meetingSlug: slug,
              userId: meta.user.id,
            })
          );
        }
      }
      if (room.size === 0) {
        this.meetingRooms.delete(slug);
      }
    }
    meta.meetingSlug = null;
  }

  getOnlineUserIds(): number[] {
    return Array.from(this.userSockets.keys());
  }

  sendToUser(userId: number, payload: unknown) {
    const set = this.userSockets.get(userId);
    if (!set) return;
    const text = JSON.stringify(payload);
    for (const meta of set) {
      if (meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.send(text);
      }
    }
  }

  broadcastToRoom(roomKey: string, payload: unknown) {
    const text = JSON.stringify(payload);
    for (const meta of this.sockets) {
      if (meta.rooms.has(roomKey) && meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.send(text);
      }
    }
  }

  broadcastAll(payload: unknown) {
    const text = JSON.stringify(payload);
    for (const meta of this.sockets) {
      if (meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.send(text);
      }
    }
  }
}

export const wsHub = new WsHub();
