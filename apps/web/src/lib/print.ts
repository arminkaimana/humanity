/** Prints one printable area of the page (receipt, family key sheet, author key sheet). Everything else is hidden by print CSS. */
export function printArea(name: string): void {
  document.body.dataset.print = name;
  const clear = () => {
    delete document.body.dataset.print;
    window.removeEventListener("afterprint", clear);
  };
  window.addEventListener("afterprint", clear);
  window.print();
  // Some browsers do not fire afterprint reliably.
  setTimeout(clear, 1000);
}
