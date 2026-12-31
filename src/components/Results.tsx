import { memo, type ComponentProps } from 'react'
import DashboardRaw from './Dashboard'
import EnvironmentRaw from './Environment'

// the charts do not depend on the time of day, so they are left alone while the sun moves
const Dashboard = memo(DashboardRaw), Environment = memo(EnvironmentRaw)

/** The figures and charts under the map. Their chart library is large, so they are downloaded apart from the page. */
export default function Results({ years, carbonPrice, ...d }: ComponentProps<typeof DashboardRaw> & Pick<ComponentProps<typeof EnvironmentRaw>, 'years' | 'carbonPrice'>) {
  return (
    <>
      <Dashboard {...d} />
      {d.treeCount > 0 && <Environment years={years} f={d.f} carbonPrice={carbonPrice} year={d.year} />}
    </>
  )
}
