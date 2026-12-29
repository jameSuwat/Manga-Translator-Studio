import { runRoute } from '../../../lib/serverless.js';

export default (req, res) => runRoute('/settings/keys/:id', { id: req.query.id })(req, res);
