// A store call that the test can hold: every push waits in `open` until release() is called for it.
export const createSlowPush = () => {
    const sent = [], waiting = [];
    const push = (targetId, job) => new Promise((resolve) => {
        waiting.push(() => { sent.push({ targetId, data: JSON.parse(job.payload), whole: job.whole, force: job.force }); resolve({ ok: true, revision: sent.length }); });
    });
    // lets the queue run until it is empty
    const drain = async () => {
        for (let idle = 0; idle < 3;) {
            const next = waiting.shift();
            if (next) { next(); idle = 0; } else idle++;
            await new Promise((r) => setImmediate(r));
        }
    };
    return { push, sent, drain };
};
