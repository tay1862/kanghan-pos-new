import { createRoot } from 'react-dom/client';
import { App } from '../src/app';
import { createDemo } from '../src/demo';
import { FontStatus } from '../src/native-typography';

const root = document.getElementById('root');
if (!root) throw new Error('Demo root missing');
const session = createDemo();
void session.start();
createRoot(root).render(
  <FontStatus.Provider value={true}>
    <App
      session={session}
      onLocaleChange={(locale) => {
        document.documentElement.lang = locale;
      }}
    />
  </FontStatus.Provider>,
);
