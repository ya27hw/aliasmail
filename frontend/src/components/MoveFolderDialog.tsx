import { useFoldersQuery } from "../api/queries";
import type { MoveTarget } from "../api/types";
import { folderLabel } from "../lib/folders";
import { Button, Dialog, ErrorState, LoadingRows } from "./ui";

// The folders a message can be moved to, from the folders the server lists for its account. The folder it is in is left out.
export function MoveFolderDialog({
  accountId,
  currentFolder,
  onClose,
  onChoose,
}: {
  accountId: number;
  currentFolder: string;
  onClose: () => void;
  onChoose: (target: MoveTarget) => void;
}) {
  const folders = useFoldersQuery(accountId);
  return (
    <Dialog
      title="Move to folder"
      open
      onClose={onClose}
      size="sm"
      footer={
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      {folders.isPending ? <LoadingRows variant="list" label="Loading folders…" /> : null}
      {folders.isError ? (
        <ErrorState title="Couldn't load folders." detail={folders.error.message} onRetry={() => void folders.refetch()} />
      ) : null}
      {folders.data ? (
        <ul className="grid gap-1">
          {folders.data
            .filter((folder) => folder.name !== currentFolder)
            .map((folder) => (
              <li key={folder.name}>
                <Button className="w-full justify-start" onClick={() => onChoose({ kind: "folder", name: folder.name })}>
                  {folderLabel(folder.name)}
                </Button>
              </li>
            ))}
        </ul>
      ) : null}
    </Dialog>
  );
}
