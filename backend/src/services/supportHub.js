const { EventEmitter } = require('events');

// In-process real-time pub/sub for SSE streams (messages, queue updates, claims, closures).
function createSupportHub() {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);

  return {
    publishConversationEvent(conversationId, eventName, payload) {
      emitter.emit(`conversation:${conversationId}`, { event: eventName, data: payload });
    },

    subscribeConversation(conversationId, listener) {
      const channel = `conversation:${conversationId}`;
      emitter.on(channel, listener);
      return () => emitter.off(channel, listener);
    },

    publishQueueEvent(eventName, payload) {
      emitter.emit('queue', { event: eventName, data: payload });
    },

    subscribeQueue(listener) {
      emitter.on('queue', listener);
      return () => emitter.off('queue', listener);
    },
  };
}

module.exports = { createSupportHub };