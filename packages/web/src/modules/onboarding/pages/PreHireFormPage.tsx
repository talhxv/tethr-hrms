import { Link } from 'react-router-dom';

import { useQuery } from '../../../app/apollo-hooks';
import { EmployeeIntakePage } from '../../forms/pages/EmployeeIntakePage';
import { MY_PRE_HIRE_FORM_LINK_QUERY } from '../graphql/onboarding.operations';

import { PreHireLayout } from './PreHirePortalPage';

type FormLinkData = {
  readonly myPreHireFormLink: { readonly token: string; readonly submitted: boolean } | null;
};

/**
 * The onboarding form inside the pre-hire portal: the same form engine as the
 * public intake link, opened with a link minted for this hire's record.
 */
export const PreHireFormPage = () => {
  const { data, loading, error } = useQuery<FormLinkData>(MY_PRE_HIRE_FORM_LINK_QUERY, {
    fetchPolicy: 'network-only',
  });
  const link = data?.myPreHireFormLink ?? null;
  const back = (
    <Link className="button button-primary" to="/welcome">
      Back to your onboarding
    </Link>
  );

  if (loading) {
    return (
      <PreHireLayout employerName={null}>
        <p className="page-subtitle">Opening your form…</p>
      </PreHireLayout>
    );
  }
  if (error || link === null || link.submitted) {
    return (
      <PreHireLayout employerName={null}>
        <p className="prehire-copy">
          {link?.submitted
            ? 'You have already sent your onboarding form.'
            : 'Your onboarding form opens once your offer is accepted and your record is ready.'}
        </p>
        {back}
      </PreHireLayout>
    );
  }
  return <EmployeeIntakePage afterSubmit={<div className="prehire-actions">{back}</div>} token={link.token} />;
};
