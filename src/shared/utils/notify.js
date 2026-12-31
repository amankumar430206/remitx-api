import { notificationQueue } from '../../config/queues.js';
import { logger } from './logger.js';

// Call after the change is committed. A notification that cannot be queued never undoes it.
export const enqueueNotification = (eventType, payload) => {
  notificationQueue.add(eventType, payload, { attempts: 3 })
    .catch((err) => logger.warn({ eventType, err: err.message }, 'Could not queue notification'));
};
