import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AuthView from './AuthView';
import { loginApi, registerApi, setAuthSession } from '../api/client';

vi.mock('../api/client', () => ({
  loginApi: vi.fn(),
  registerApi: vi.fn(),
  setAuthSession: vi.fn(),
}));

const mockLogin = vi.mocked(loginApi);
const mockRegister = vi.mocked(registerApi);
const mockSetSession = vi.mocked(setAuthSession);

const session = {
  token: 'token-123',
  user: { id: 'user-1', email: 'student@example.com', name: 'Student' },
};

describe('AuthView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('signs in with valid credentials and persists the session', async () => {
    mockLogin.mockResolvedValue(session);
    const onAuthenticated = vi.fn();
    const user = userEvent.setup();

    render(<AuthView onAuthenticated={onAuthenticated} />);

    await user.type(screen.getByLabelText('Email'), 'student@example.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith({
        email: 'student@example.com',
        password: 'password123',
      });
    });
    expect(mockSetSession).toHaveBeenCalledWith(session);
    expect(onAuthenticated).toHaveBeenCalledWith(session);
  });

  it('creates an account and includes the optional display name', async () => {
    mockRegister.mockResolvedValue(session);
    const onAuthenticated = vi.fn();
    const user = userEvent.setup();

    render(<AuthView onAuthenticated={onAuthenticated} />);

    await user.click(screen.getByRole('tab', { name: 'Create account' }));
    await user.type(screen.getByLabelText('Name'), 'Student');
    await user.type(screen.getByLabelText('Email'), 'student@example.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith({
        email: 'student@example.com',
        password: 'password123',
        name: 'Student',
      });
    });
    expect(onAuthenticated).toHaveBeenCalledWith(session);
  });

  it('shows the server error and does not authenticate on failure', async () => {
    mockLogin.mockRejectedValue(new Error('Invalid email or password.'));
    const onAuthenticated = vi.fn();
    const user = userEvent.setup();

    render(<AuthView onAuthenticated={onAuthenticated} />);

    await user.type(screen.getByLabelText('Email'), 'student@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(mockSetSession).not.toHaveBeenCalled();
  });
});
