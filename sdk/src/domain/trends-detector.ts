import { Result } from '../shared/result'
import { TrendInput, TrendPattern } from './attendance-trends'

/** Puerto: detecta patrones a partir de registros ya seudonimizados. */
export type TrendsDetector = (
  input: TrendInput,
) => Promise<Result<TrendPattern[]>>
