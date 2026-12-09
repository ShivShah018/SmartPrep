import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from './App';

describe('App authentication gate', () => {
  it('shows the sign-in experience when no session is stored', () => {
    localStorage.clear();
    render(<App />);

    expect(screen.getByRole('tab', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText('Study workspace ready')).not.toBeInTheDocument();
  });
});
