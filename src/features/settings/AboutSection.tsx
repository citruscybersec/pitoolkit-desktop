import { Link } from '../../app/router';
import { Card } from '../../ui';
import { UpdateSettings } from '../updates-app';

export function AboutSection() {
  return (
    <section aria-labelledby="settings-about-heading" className="settings-section">
      <h2 id="settings-about-heading">About</h2>
      <Card className="settings-about">
        <p>
          <strong>PIToolkit desktop</strong>, version {__APP_VERSION__}.{' '}
          <Link to="/whats-new" className="link">
            See what&rsquo;s new in each version
          </Link>
        </p>
        <p>
          Your records are kept in a database on this computer. Case files are kept in each case&rsquo;s own folder.
        </p>
        <p>PIToolkit desktop is free and open source software, released under the MIT license.</p>
        <UpdateSettings />
      </Card>
    </section>
  );
}
