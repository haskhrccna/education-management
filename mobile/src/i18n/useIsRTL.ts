import i18next, { dir } from 'i18next';
import { useEffect, useState } from 'react';

/** Returns true when the current locale is RTL. */
export function useIsRTL(): boolean {
  const [rtl, setRtl] = useState(dir());

  useEffect(() => {
    const handleChange = () => setRtl(dir());
    i18next.on('languageChanged', handleChange);
    return () => i18next.off('languageChanged', handleChange);
  }, []);

  return rtl === 'rtl';
}
