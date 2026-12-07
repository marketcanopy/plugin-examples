import { listen } from '../../shared/http.ts';
import { buildServer } from './server.ts';
import { TaskStore } from './store.ts';

const store = new TaskStore();
listen('task-board', () => buildServer(store));
