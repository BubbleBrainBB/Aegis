import { toast } from 'sonner';
import type { PageInfo } from '../../../shared/pages';
import { usePageStore } from '../../store/usePageStore';
import { copyPageLink, removePageWithConfirm } from '../../utils/page-actions';
import { ArrowUp, Link, MoreHorizontal, Pin, Trash2 } from '../icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu';

const MENU_ITEM = 'gap-2 py-1.5 pl-2 pr-3 text-[13px] text-[var(--text-secondary)]';
const MENU_ICON = { className: 'h-4 w-4 flex-shrink-0 text-[var(--text-muted)]', strokeWidth: 1.6 };

/**
 * The "···" of a page wherever it is listed: pin, copy its link, delete. Where
 * the list shows which page sits under which, a subpage can also be moved out
 * to the top.
 */
export function PageRowMenu({
  page,
  open,
  onOpenChange,
  buttonClassName,
  nested = false,
}: {
  page: PageInfo;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  buttonClassName: string;
  /** The list shows subpages under their page. */
  nested?: boolean;
}) {
  const setPinned = usePageStore((state) => state.setPinned);
  const move = usePageStore((state) => state.move);
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="Page actions" title="Page actions" data-page-row-menu onClick={(event) => event.stopPropagation()} className={buttonClassName}>
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="min-w-[184px]" onClick={(event) => event.stopPropagation()}>
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => void setPinned(page.id, !page.pinned)}>
          <Pin {...MENU_ICON} />
          {page.pinned ? 'Unpin' : 'Pin'}
        </DropdownMenuItem>
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => void copyPageLink(page)}>
          <Link {...MENU_ICON} />
          Copy link
        </DropdownMenuItem>
        {nested && page.parentId ? (
          <DropdownMenuItem
            className={MENU_ITEM}
            data-page-move-top
            onSelect={() =>
              void move(page.id, null).then((refusal) => {
                if (refusal) toast.error(refusal);
              })
            }
          >
            <ArrowUp {...MENU_ICON} />
            Move to top level
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem className={`${MENU_ITEM} text-[var(--error)]`} onSelect={() => void removePageWithConfirm(page)}>
          <Trash2 className="h-4 w-4 flex-shrink-0" strokeWidth={1.6} />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
