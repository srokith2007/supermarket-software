import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Employees } from '../../src/renderer/pages/Employees';
import type { AuthUser } from '../../src/shared/types';
import { mockApi } from './setup';

const employee: AuthUser = {
  id: 7,
  email: 'staff@example.test',
  name: 'Shop Staff',
  role: 'EMPLOYEE',
  isActive: true,
};

describe('employee deletion UI', () => {
  it('does nothing when deletion is cancelled', async () => {
    const user = userEvent.setup();
    vi.mocked(mockApi.employees.list).mockResolvedValue({ ok: true, data: [employee] });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<Employees />);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(confirm).toHaveBeenCalledWith(
      'Delete Shop Staff? They will lose login access. Historical activity will be preserved.'
    );
    expect(mockApi.employees.update).not.toHaveBeenCalled();
    expect(screen.getByText('Shop Staff')).toBeInTheDocument();
  });

  it('confirms archival deletion and removes the account from the active list', async () => {
    const user = userEvent.setup();
    vi.mocked(mockApi.employees.list)
      .mockResolvedValueOnce({ ok: true, data: [employee] })
      .mockResolvedValueOnce({ ok: true, data: [] });
    vi.mocked(mockApi.employees.update).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<Employees />);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mockApi.employees.update).toHaveBeenCalledWith(
      employee.id,
      { deleted: true }
    ));
    await waitFor(() => expect(screen.queryByText('Shop Staff')).not.toBeInTheDocument());
    expect(await screen.findByText(/Historical activity was preserved/)).toBeInTheDocument();
  });
});
