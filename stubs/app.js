// A very small stand-in for the web framework: app.use / get / post / put with ':name' in paths; res.status() and res.json().
export const createApp = () => {
    const uses = [], routes = [];
    const add = (method) => (path, handler) => {
        const names = [];
        const pattern = new RegExp('^' + path.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
        routes.push({ method, pattern, names, handler });
    };
    const handle = (method, path, body, headers = {}) => new Promise((resolve, reject) => {
        const req = { method, path, headers, params: {}, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)) };
        const res = {
            statusCode: 200,
            status(code) { this.statusCode = code; return this; },
            json(value) { resolve({ status: this.statusCode, body: value === undefined ? undefined : JSON.parse(JSON.stringify(value)) }); return this; },
        };
        let i = 0;
        const next = () => {
            try {
                if (i < uses.length) return uses[i++](req, res, next);
                const route = routes.find(r => r.method === method && r.pattern.test(path));
                if (!route) return res.status(404).json({ error: 'No such route' });
                route.pattern.exec(path).slice(1).forEach((v, k) => { req.params[route.names[k]] = decodeURIComponent(v); });
                route.handler(req, res);
            } catch (e) { reject(e); }
        };
        next();
    });
    return { use: (fn) => uses.push(fn), get: add('GET'), post: add('POST'), put: add('PUT'), handle };
};
