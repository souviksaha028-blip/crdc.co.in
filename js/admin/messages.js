// FILE #759 · Messages in the administration: the shared screen (js/messages.js) with the administrator's and staff tools · see docs/FILE-MAP.md
import { messages } from '../messages.js';
import { ctx, area, setActions } from './shell.js';
import { statusPill, STATUS } from './review.js';

export const render = () => messages(area(), { admin: ctx.isAdmin(), staff: true, setActions, statusPill, STATUS });
