export function shiftDeadline(start = new Date()) {
    const end = new Date(start);
    end.setHours(22, 0, 0, 0);
    return end.getTime();
}

export function createShiftGuard({ end = shiftDeadline(), now = Date.now, onEnd }) {
    let ending;
    return {
        end,
        async check() {
            if (ending) { await ending; return false; }
            if (now() < end) return true;
            ending = Promise.resolve().then(onEnd);
            await ending;
            return false;
        },
    };
}

export async function within(operation, milliseconds) {
    let timer;
    try {
        await Promise.race([
            Promise.resolve().then(operation),
            new Promise(resolve => { timer = setTimeout(resolve, milliseconds); }),
        ]);
    } finally { clearTimeout(timer); }
}
