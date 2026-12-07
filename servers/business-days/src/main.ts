import { listen } from '../../shared/http.ts';
import { buildServer } from './server.ts';

listen('business-days', buildServer);
