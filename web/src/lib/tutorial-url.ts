export function isTutorialUrl(value: string): boolean {
    if (!/^https?:\/\//i.test(value) || /[\s\\\p{Cc}]/u.test(value)) return false;
    try {
        const url = new URL(value);
        return Boolean(url.hostname && !url.username && !url.password);
    } catch {
        return false;
    }
}
