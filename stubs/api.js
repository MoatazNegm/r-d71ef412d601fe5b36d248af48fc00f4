// How the screens call the server. The errors are built as the screens' data layer builds them: message = the server's `error`,
// and `errorAr` and `code` are copied when the reply has them. The screens' data layer is not part of this task.
export const createApi = (server, user = 'tester') => {
    const call = async (method, path, body) => {
        const r = await server.handle(method, path, body, { 'x-user': user });
        if (r.status >= 400) {
            const e = new Error(r.body?.error || `Request failed: ${r.status}`);
            if (r.body?.errorAr) e.errorAr = r.body.errorAr;
            if (r.body?.code) e.code = r.body.code;
            throw e;
        }
        return r.body;
    };
    return {
        get: (what) => call('GET', `/api/v1/${what}`),
        post: (what, data) => call('POST', `/api/v1/${what}`, data),
        put: (what, id, data) => call('PUT', `/api/v1/${what}/${encodeURIComponent(id)}`, data),
    };
};
