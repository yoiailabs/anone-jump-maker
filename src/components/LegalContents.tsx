/** 本文の見出しから目次を作り、見出しの変更・追加にも追従する。 */
export function LegalContents({ sections }: { sections: readonly { heading: string }[] }) {
  return (
    <nav className="legal-contents" aria-label="目次">
      {sections.map(({ heading }, index) => (
        <a key={heading} href={`#article-${index + 1}`}>{heading}</a>
      ))}
    </nav>
  );
}
