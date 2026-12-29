import clsx from 'clsx';
import { useEffect, useRef } from 'preact/hooks';

interface DialogProps {
  isOpen: boolean;
  onClose: () => void;
  children: any;
  className?: string;
  containerClassName?: string;
  preventClose?: boolean;
}

function Dialog({
  isOpen,
  onClose,
  children,
  className = '',
  containerClassName = '',
  preventClose = false,
}: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) {
      return;
    }

    if (isOpen) {
      dialog.showModal();
    } else {
      dialog.close();
    }
  }, [isOpen]);

  const handleCancel = (event: Event) => {
    if (preventClose) {
      event.preventDefault();
    }
  };

  const handleClose = () => {
    if (preventClose) {
      dialogRef.current?.showModal();
      return;
    }

    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className={clsx(
        'shadow-lg backdrop:bg-black/40 fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 border border-black outline-none overflow-visible max-sm:min-w-0 max-sm:max-w-[calc(100vw-2rem)]',
        className,
      )}
      onCancel={handleCancel}
      onClose={handleClose}
    >
      <div
        className={clsx(
          'bg-white p-4 rounded-md min-w-75 min-h-25 max-h-[95vh] overflow-y-auto max-sm:min-w-0 max-sm:max-h-[calc(100dvh-2rem)]',
          containerClassName,
        )}
      >
        {children}
      </div>
    </dialog>
  );
}

export default Dialog;
