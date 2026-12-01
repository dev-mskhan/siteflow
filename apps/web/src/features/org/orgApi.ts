/**
 * orgApi — Organization CRUD endpoints.
 * Response envelope: { success: true, data: { organization | organizations } }
 */
import { baseApi } from '../../services/baseApi';
import type { MemberDTO, OrgDTO } from './orgSlice';
import type { PermissionKey } from '../../lib/permissions';
import type { BillingStatusResponse } from '../billing/billingApi';

interface ListOrgsResponse    { organizations: OrgDTO[] }
interface SingleOrgResponse   { organization: OrgDTO }
export interface MyOrgContextResponse {
  organization: OrgDTO;
  membership: MemberDTO;
  permissions: PermissionKey[];
  entitlements: BillingStatusResponse;
}

export const orgApi = baseApi.injectEndpoints({
  endpoints: (b) => ({

    listOrgs: b.query<ListOrgsResponse, void>({
      query: () => '/organizations',
      transformResponse: (r: { data: ListOrgsResponse }) => r.data,
      providesTags: ['Organization'],
    }),

    getOrg: b.query<SingleOrgResponse, string>({
      query: (orgId) => `/organizations/${orgId}`,
      transformResponse: (r: { data: SingleOrgResponse }) => r.data,
      providesTags: (_r, _e, orgId) => [{ type: 'Organization', id: orgId }],
    }),

    getMyOrgContext: b.query<MyOrgContextResponse, string>({
      query: (orgId) => `/organizations/${orgId}/me`,
      transformResponse: (r: { data: MyOrgContextResponse }) => r.data,
      providesTags: (_r, _e, orgId) => [{ type: 'Organization', id: orgId }],
    }),

    createOrg: b.mutation<SingleOrgResponse, { name: string; slug?: string }>({
      query: (body) => ({ url: '/organizations', method: 'POST', body }),
      transformResponse: (r: { data: SingleOrgResponse }) => r.data,
      invalidatesTags: ['Organization'],
    }),

    updateOrg: b.mutation<SingleOrgResponse, { orgId: string; name: string }>({
      query: ({ orgId, name }) => ({ url: `/organizations/${orgId}`, method: 'PATCH', body: { name } }),
      transformResponse: (r: { data: SingleOrgResponse }) => r.data,
      invalidatesTags: (_r, _e, { orgId }) => [{ type: 'Organization', id: orgId }],
    }),

    deleteOrg: b.mutation<void, { orgId: string }>({
      query: ({ orgId }) => ({ url: `/organizations/${orgId}`, method: 'DELETE' }),
      invalidatesTags: (_r, _e, { orgId }) => [
        { type: 'Organization', id: orgId },
        'Organization',
      ],
    }),

  }),
  overrideExisting: false,
});

export const {
  useListOrgsQuery,
  useGetOrgQuery,
  useGetMyOrgContextQuery,
  useCreateOrgMutation,
  useUpdateOrgMutation,
  useDeleteOrgMutation,
} = orgApi;
