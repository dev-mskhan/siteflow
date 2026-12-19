import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { ProjectDTO } from './projectTypes';

interface ProjectState {
  /**
   * The project currently open in /org/:orgId/projects/:projectId.
   * Cleared when navigating away.
   */
  activeProject: ProjectDTO | null;

  /**
   * Internal optimistic-lock version for the active project.
   * NOT present on ProjectDTO (server strips it) — tracked separately here.
   */
  activeProjectVersion: number;

  /** Resolved project-level capability keys for the active project */
  projectPermissions: string[];

  /** Active project membership (if user is a direct project member) */
  projectMembership: { id: string; role: string; status: string } | null;

  isProjectLoading: boolean;
}

const initialState: ProjectState = {
  activeProject: null,
  activeProjectVersion: 1,
  projectPermissions: [],
  projectMembership: null,
  isProjectLoading: false,
};

const projectSlice = createSlice({
  name: 'project',
  initialState,
  reducers: {
    projectLoaded: (
      state,
      action: PayloadAction<{ project: ProjectDTO; version: number }>,
    ) => {
      state.activeProject = action.payload.project;
      state.activeProjectVersion = action.payload.version;
      state.isProjectLoading = false;
    },
    projectPermissionsLoaded: (
      state,
      action: PayloadAction<{
        permissions: string[];
        membership: { id: string; role: string; status: string } | null;
      }>,
    ) => {
      state.projectPermissions = action.payload.permissions;
      state.projectMembership = action.payload.membership;
    },
    projectLoadingStarted: (state) => {
      state.isProjectLoading = true;
    },
    projectCleared: (state) => {
      state.activeProject = null;
      state.activeProjectVersion = 1;
      state.projectPermissions = [];
      state.projectMembership = null;
      state.isProjectLoading = false;
    },
    /** Called after a successful PATCH to bump the tracked version */
    projectVersionBumped: (state, action: PayloadAction<number>) => {
      state.activeProjectVersion = action.payload;
    },
  },
});

export const {
  projectLoaded,
  projectPermissionsLoaded,
  projectLoadingStarted,
  projectCleared,
  projectVersionBumped,
} = projectSlice.actions;

export default projectSlice.reducer;
