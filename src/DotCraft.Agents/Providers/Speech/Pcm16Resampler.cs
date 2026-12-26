using System.Runtime.InteropServices;

namespace DotCraft.Agents;

internal sealed class Pcm16Resampler(int sourceRate, int targetRate)
{
    private const int Lobes = 8;

    private readonly double _step = (double)sourceRate / targetRate;
    private readonly double _cutoff = Math.Min(1, (double)targetRate / sourceRate);
    private readonly List<short> _samples = [];
    private long _firstSample;
    private long _produced;

    private double Reach => Lobes / _cutoff;

    public byte[] Convert(ReadOnlySpan<byte> pcm)
    {
        _samples.AddRange(MemoryMarshal.Cast<byte, short>(pcm));
        return Produce(_firstSample + _samples.Count - Reach);
    }

    public byte[] Finish() => Produce(_firstSample + _samples.Count);

    private byte[] Produce(double end)
    {
        var output = new List<short>();
        for (; _produced * _step < end; _produced++)
            output.Add(Interpolate(_produced * _step));

        var consumed = (int)Math.Clamp((long)(_produced * _step - Reach) - _firstSample, 0, _samples.Count);
        _samples.RemoveRange(0, consumed);
        _firstSample += consumed;
        return MemoryMarshal.AsBytes(CollectionsMarshal.AsSpan(output)).ToArray();
    }

    private short Interpolate(double position)
    {
        var first = Math.Max(_firstSample, (long)Math.Ceiling(position - Reach));
        var last = Math.Min(_firstSample + _samples.Count - 1, (long)Math.Floor(position + Reach));
        double sum = 0, weights = 0;
        for (var index = first; index <= last; index++)
        {
            var distance = (index - position) * _cutoff;
            var window = 0.5 + 0.5 * Math.Cos(Math.PI * distance / Lobes);
            var weight = distance == 0 ? 1 : window * Math.Sin(Math.PI * distance) / (Math.PI * distance);
            sum += weight * _samples[(int)(index - _firstSample)];
            weights += weight;
        }

        return (short)Math.Clamp(Math.Round(sum / weights), short.MinValue, short.MaxValue);
    }
}
