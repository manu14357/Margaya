import { useT } from "../lib/i18n";
import { api } from "../lib/ipc";

/** No server is signed in: what for, and the way to the server list. */
export function SignedOut({ text }: { text: string }) {
  const t = useT();
  return (
    <div className="signed-out" role="status">
      <img src="./logo.svg" alt="" width={32} height={32} />
      <p>{text}</p>
      <button
        type="button"
        className="button primary"
        onClick={() => void api.openServerList().catch(() => {})}
      >
        {t("menu.servers")}
      </button>
    </div>
  );
}
