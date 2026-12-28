import { useState, type FormEvent } from 'react';
import { loginUser, setStoredToken, signupUser, type AuthUser } from '../api/client';

interface AuthPortalProps {
  onSuccess: (user: AuthUser) => void;
}

export function AuthPortal({ onSuccess }: AuthPortalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [empId, setEmpId] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [department, setDepartment] = useState('');
  const [shift, setShift] = useState('Morning');
  const [position, setPosition] = useState('Supervisor');
  const [secretKey, setSecretKey] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (mode === 'login') {
        const { token, user } = await loginUser(username, password);
        setStoredToken(token);
        onSuccess(user);
      } else {
        const { token, user } = await signupUser({
          empId,
          username,
          password,
          fullName,
          department,
          shift,
          position,
          secretKey,
        });
        setStoredToken(token);
        onSuccess(user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="app-frame">
      <div className="auth-scroll">
        <div className="auth-hero">
          <div
            className="avatar-circle"
            style={{ width: 56, height: 56, margin: '0 auto 0.75rem', fontSize: '1.15rem', fontWeight: 800 }}
          >
            AL
          </div>
          <h1 className="auth-title">Ambulance Lot</h1>
          <p className="auth-subtitle">Emergency Lot &amp; Staff Portal</p>
        </div>

        <section className="glass-card auth-card">
          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={`auth-tab ${mode === 'signup' ? 'active' : ''}`}
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
            >
              Create Account
            </button>
          </div>

          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            {mode === 'signup' && (
              <div className="auth-row">
                <label className="auth-field">
                  <span>Employee ID</span>
                  <input
                    type="text"
                    required
                    placeholder="e.g. ss58"
                    value={empId}
                    onChange={(e) => setEmpId(e.target.value)}
                    autoComplete="off"
                  />
                </label>

                <label className="auth-field">
                  <span>Full Name</span>
                  <input
                    type="text"
                    required
                    placeholder="Enter name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    autoComplete="name"
                  />
                </label>
              </div>
            )}

            <label className="auth-field">
              <span>{mode === 'login' ? 'Full Name or Username' : 'Username'}</span>
              <input
                type="text"
                required
                placeholder={mode === 'login' ? 'e.g. Monu or supervisor1' : 'e.g. supervisor1'}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
              />
            </label>

            {mode === 'signup' && (
              <>
                <label className="auth-field">
                  <span>Department</span>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Stitching, Packing, Admin"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                  />
                </label>

                <div className="auth-row">
                  <label className="auth-field">
                    <span>Shift</span>
                    <select value={shift} onChange={(e) => setShift(e.target.value)}>
                      <option value="Morning">Morning</option>
                      <option value="Evening">Evening</option>
                      <option value="Quality">Quality</option>
                      <option value="Night">Night</option>
                    </select>
                  </label>

                  <label className="auth-field">
                    <span>Position</span>
                    <select value={position} onChange={(e) => setPosition(e.target.value)}>
                      <option value="Supervisor">Supervisor</option>
                      <option value="Manager">Manager</option>
                      <option value="Admin">Admin</option>
                      <option value="head">Head</option>
                    </select>
                  </label>
                </div>
              </>
            )}

            <label className="auth-field">
              <span>Password</span>
              <input
                type="password"
                required
                minLength={mode === 'signup' ? 4 : 1}
                placeholder={mode === 'login' ? 'Enter your password' : 'Minimum 4 characters'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </label>

            {mode === 'signup' && (
              <label className="auth-field">
                <span>Authorization Secret Key</span>
                <div className="secret-input-wrap">
                  <input
                    type={showSecret ? 'text' : 'password'}
                    required
                    placeholder="Enter admin secret key"
                    value={secretKey}
                    onChange={(e) => setSecretKey(e.target.value)}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="secret-toggle-btn"
                    onClick={() => setShowSecret((prev) => !prev)}
                    aria-label={showSecret ? 'Hide secret key' : 'Show secret key'}
                  >
                    {showSecret ? 'Hide' : 'Show'}
                  </button>
                </div>
                <small className="auth-hint">
                  Required to prevent unauthorized account creation.
                </small>
              </label>
            )}

            <button type="submit" className="auth-submit-btn" disabled={loading}>
              {loading
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In →'
                  : 'Verify Key & Create Account →'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
